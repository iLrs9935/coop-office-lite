#[path = "../../../tools/corpus/src/allfonts.rs"]
#[allow(dead_code)]
pub(crate) mod allfonts;
pub mod compiler;
mod operations;
mod output;
pub(crate) mod package;
mod pdf;
pub mod protocol;

use crate::{editor_input, text_import, x2t_task};
use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;

const DOCUMENT_OUTPUTS: &[&str] = &["docx", "odt", "rtf", "txt"];
const SPREADSHEET_OUTPUTS: &[&str] = &["xlsx", "ods", "csv"];
const PRESENTATION_OUTPUTS: &[&str] = &["pptx", "odp"];
const TEXT_LIMIT: usize = 256 * 1024;

pub struct Engine {
    pub(super) resources: Result<PathBuf, String>,
    pub(super) executable_dir: Option<PathBuf>,
    pub(super) version: String,
    pub(super) fonts: Option<tempfile::TempDir>,
    pub(super) pdf_assets: std::sync::OnceLock<tempfile::TempDir>,
}

impl Engine {
    pub fn new(
        resources: Result<PathBuf, String>,
        executable_dir: Option<PathBuf>,
        version: String,
    ) -> Self {
        Self {
            resources,
            executable_dir,
            version,
            fonts: None,
            pdf_assets: std::sync::OnceLock::new(),
        }
    }

    pub(super) fn font_dir(&mut self, binaries: &Path) -> Result<&Path, String> {
        if self.fonts.is_none() {
            let fonts = scratch()?;
            if !x2t_task::generate_fonts(
                fonts.path(),
                binaries,
                self.executable_dir.as_deref(),
                &|_| {},
            ) {
                return Err("Could not generate the font cache needed for PDF export".into());
            }
            self.fonts = Some(fonts);
        }
        self.fonts
            .as_ref()
            .map(|fonts| fonts.path())
            .ok_or_else(|| "Font cache unavailable".into())
    }

    pub(super) fn convert_into(
        &mut self,
        input: &Path,
        output: &Path,
        work: &Path,
        extension: &str,
    ) -> Result<(), String> {
        let binaries = self
            .resources
            .as_ref()
            .map_err(Clone::clone)?
            .join("binaries");
        let binaries = x2t_task::strip_extended_prefix(&binaries);
        let exe_dir = self.executable_dir.clone();
        let x2t = x2t_task::find_x2t(&binaries, exe_dir.as_deref())?;
        let kind = text_import::TextKind::for_path(input);
        let options = kind
            .map(|kind| text_import::detect_file(input, kind))
            .transpose()
            .map_err(|error| error.to_string())?;
        let prepared = editor_input::prepare_editor_input(input, work, kind, options)?;
        let editor_bin = work.join("Editor.bin");
        let import_options = prepared
            .options
            .map(|options| options.xml_elements())
            .unwrap_or_default();
        run_x2t(
            &x2t,
            &binaries,
            prepared.path(),
            &editor_bin,
            work,
            x2t_task::EDITOR_BIN_FORMAT,
            &import_options,
        )?;

        if extension == "pdf" {
            let fonts = self.font_dir(&binaries)?;
            x2t_task::convert_to_pdf(
                &binaries,
                exe_dir.as_deref(),
                path_text(&editor_bin)?,
                path_text(output)?,
                work,
                fonts,
                &|_| {},
                None,
            )?;
        } else {
            let export_options = text_import::TextKind::for_path(output)
                .map(|kind| {
                    text_import::TextOptions {
                        encoding: text_import::ENCODING_UTF8,
                        delimiter: Some(text_import::DELIMITER_COMMA),
                        bom: false,
                        crlf: false,
                        trailing_breaks: 0,
                    }
                    .for_kind(kind)
                    .xml_elements()
                })
                .unwrap_or_default();
            run_x2t(
                &x2t,
                &binaries,
                &editor_bin,
                output,
                work,
                x2t_task::detect_format(output),
                &export_options,
            )?;
        }
        if !output.is_file() {
            return Err("The converter did not produce an output file".into());
        }
        Ok(())
    }
}

pub(crate) fn run_x2t(
    exe: &Path,
    binaries: &Path,
    input: &Path,
    output: &Path,
    work: &Path,
    format: i32,
    extra: &str,
) -> Result<(), String> {
    let params = x2t_task::params_path(work, "automation");
    let xml = x2t_task::convert_params_xml(
        path_text(input)?,
        path_text(output)?,
        format,
        path_text(work)?,
        extra,
    );
    x2t_task::write_file(&params, &xml)?;
    let mut command = Command::new(exe);
    command
        .current_dir(binaries)
        .arg(params)
        .envs(x2t_task::convert_env(binaries));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let result = x2t_task::run_with_time_limit(&mut command, x2t_task::DOCUMENT_TIME_LIMIT)
        .map_err(|error| error.to_string())?;
    if !result.status.success() {
        let message = String::from_utf8_lossy(&result.stderr);
        return Err(format!(
            "Conversion failed ({}): {}",
            result.status,
            message.trim()
        ));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct FileInfo {
    pub path: PathBuf,
    pub format: String,
    pub kind: &'static str,
    pub size_bytes: u64,
}

pub fn inspect(path: &Path) -> Result<FileInfo, String> {
    let (path, size_bytes) = local_file(path)?;
    let format = extension(&path).ok_or("The input path requires a file extension")?;
    let kind = match x2t_task::detect_format(&path) {
        65..=79 => "document",
        129..=138 => "presentation",
        257..=266 => "spreadsheet",
        513 => "pdf",
        _ if matches!(format.as_str(), "md" | "markdown") => "markdown",
        _ => return Err(format!("Unsupported input format: {format}")),
    };
    Ok(FileInfo {
        path,
        format,
        kind,
        size_bytes,
    })
}

pub fn formats() -> Value {
    json!({
        "convertInput": x2t_task::CONVERTED_EXTENSIONS,
        "convertOutput": {
            "document": DOCUMENT_OUTPUTS, "spreadsheet": SPREADSHEET_OUTPUTS,
            "presentation": PRESENTATION_OUTPUTS, "anyOfficeFamily": ["pdf"]
        },
        "inspectAdditional": ["pdf", "md", "markdown"],
        "extractText": x2t_task::CONVERTED_EXTENSIONS.iter().copied().chain(["pdf", "md", "markdown"]).collect::<Vec<_>>(),
    })
}

pub(super) fn extension(path: &Path) -> Option<String> {
    Some(path.extension()?.to_str()?.to_ascii_lowercase())
}

pub(super) fn local_file(input: &Path) -> Result<(PathBuf, u64), String> {
    let path = fs::canonicalize(input)
        .map_err(|error| format!("Could not read {}: {error}", input.display()))?;
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err(format!("Input is not a regular file: {}", path.display()));
    }
    Ok((x2t_task::strip_extended_prefix(&path), metadata.len()))
}

pub(super) fn scratch() -> Result<tempfile::TempDir, String> {
    tempfile::Builder::new()
        .prefix("colite-")
        .tempdir()
        .map_err(|error| error.to_string())
}

pub(super) fn path_text(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| format!("Path is not valid Unicode: {}", path.display()))
}

pub(super) fn read_text(path: &Path) -> Result<String, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take((TEXT_LIMIT + 1) as u64).read_to_end(&mut bytes))
        .map_err(|error| error.to_string())?;
    if bytes.len() > TEXT_LIMIT {
        return Err(format!(
            "Extracted text exceeds the {TEXT_LIMIT}-byte limit"
        ));
    }
    let text = String::from_utf8(bytes).map_err(|_| "The extracted text is not valid UTF-8")?;
    Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).to_owned())
}
