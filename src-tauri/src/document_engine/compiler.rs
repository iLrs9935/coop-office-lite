//! One compiler service shared by the desktop workbench, CLI and MCP.
use super::{
    output,
    protocol::{Error, Result},
    scratch, Engine,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

pub const SPEC: &str = include_str!("../../../src/compiler/spec.json");
const WORKER: &[u8] = include_bytes!("../../../src/compiler/compiler.bundle.cjs");
const MAX_HTML: u64 = 16 * 1024 * 1024;
pub const TARGETS: &[&str] = &["pdf", "docx", "pptx", "xlsx", "md"];

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PageOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orientation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub margin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width_mm: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height_mm: Option<f64>,
}
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CompileOptions {
    pub path: Option<PathBuf>,
    pub html: Option<String>,
    pub targets: Vec<String>,
    pub output: Option<PathBuf>,
    pub output_dir: Option<PathBuf>,
    pub base_dir: Option<PathBuf>,
    #[serde(default)]
    pub page: PageOptions,
    #[serde(default)]
    pub overwrite: bool,
}
fn error(code: &str, message: impl Into<String>) -> Error {
    Error::new(
        match code {
            "INVALID_ARGUMENT" => "INVALID_ARGUMENT",
            "INPUT_ERROR" => "INPUT_ERROR",
            "INVALID_DOCUMENT" => "INVALID_DOCUMENT",
            "DEPENDENCY_UNAVAILABLE" => "DEPENDENCY_UNAVAILABLE",
            "NO_STRUCTURED_DATA" => "UNSUPPORTED_FORMAT",
            "UNSUPPORTED_FORMAT" => "UNSUPPORTED_FORMAT",
            _ => "ENGINE_ERROR",
        },
        message,
    )
}
pub fn version() -> Value {
    serde_json::from_str::<Value>(SPEC).expect("compiler spec")["version"].clone()
}
pub fn spec(target: Option<&str>, example: Option<&str>) -> Result<Value> {
    let mut value: Value = serde_json::from_str(SPEC).expect("versioned compiler spec");
    if let Some(name) = example {
        return example_resource(name);
    }
    if let Some(target) = target {
        if !TARGETS.contains(&target) {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "Spec target must be pdf, docx, pptx, xlsx or md",
            ));
        }
        let detail = value["targets_detail"][target].take();
        return Ok(
            json!({"version":value["version"],"target":target,"capabilities":detail,"extensions":value["extensions"],"offline":value["offline"],"options":value["options"],"recommendations":value["recommendations"]}),
        );
    }
    Ok(value)
}
fn example_resource(name: &str) -> Result<Value> {
    let html = match name {
        "report" => include_str!("../../../src/compiler/examples/report.html"),
        "document" => include_str!("../../../src/compiler/examples/document.html"),
        "presentation" => include_str!("../../../src/compiler/examples/presentation.html"),
        "spreadsheet" => include_str!("../../../src/compiler/examples/spreadsheet.html"),
        "markdown" => include_str!("../../../src/compiler/examples/markdown.html"),
        "comprehensive" => include_str!("../../../src/compiler/examples/comprehensive.html"),
        _ => return Err(Error::new("INVALID_ARGUMENT", "Unknown compiler example")),
    };
    Ok(json!({"version":version(),"name":name,"html":html}))
}
pub fn save_source(path: &Path, html: &str) -> Result<()> {
    if html.len() as u64 > MAX_HTML {
        return Err(Error::new("INVALID_ARGUMENT", "HTML exceeds 16 MiB"));
    }
    let destination = output::destination(path, true)?;
    let work = scratch().map_err(|e| Error::new("IO_ERROR", e))?;
    let staged = work.path().join("source.html");
    fs::write(&staged, html)?;
    output::publish(&staged, &destination, true)
}
pub fn human_spec(value: &Value) -> String {
    let mut text = format!(
        "# COLite HTML Compiler · spec {}\n\n",
        value["version"].as_str().unwrap_or("1.0.0")
    );
    if let Some(target) = value["target"].as_str() {
        text += &format!(
            "## {}\n\n{}\n",
            target,
            serde_json::to_string_pretty(&value["capabilities"]).unwrap()
        );
    } else {
        text+="Targets: pdf, docx, pptx, xlsx, md\n\nUse `colite spec --target docx` for a compact target guide.\n\n";
        text += &serde_json::to_string_pretty(value).unwrap();
    }
    text+="\n\nUse semantic HTML, explicit slide roots and typed table cells. Compilation is local, script-free and offline. Inspect warnings and render Office output before delivery.\n";
    text
}
impl Engine {
    pub fn compiler_helper(&self) -> Option<PathBuf> {
        let value = std::env::var_os("COLITE_WEBKIT")
            .map(PathBuf::from)
            .or_else(|| {
                self.resources
                    .as_ref()
                    .ok()
                    .map(|p| p.join("compiler/colite-webkit"))
            });
        value.filter(|p| p.is_file())
    }
    pub fn compiler_spec(&self, target: Option<&str>, example: Option<&str>) -> Result<Value> {
        let mut value = spec(target, example)?;
        if example.is_some() {
            value["base_dir"] = self
                .resources
                .as_ref()
                .ok()
                .map(|p| p.join("compiler/examples"))
                .filter(|p| p.is_dir())
                .map(|p| json!(p))
                .unwrap_or(Value::Null);
        }
        Ok(value)
    }
    pub fn compiler_status(&self) -> Value {
        json!({"available":self.node().is_ok(),"targets":TARGETS,"spec_version":version(),"system_layout":self.compiler_helper().is_some(),"pdf_available":self.compiler_helper().is_some()&&self.node().is_ok(),"native_office":true,"target_availability":{"pdf":self.node().is_ok()&&self.compiler_helper().is_some(),"docx":self.node().is_ok(),"pptx":self.node().is_ok()&&self.compiler_helper().is_some(),"xlsx":self.node().is_ok(),"md":self.node().is_ok()}})
    }
    fn compiler_job(&self, request: &Value) -> Result<Value> {
        let assets = scratch().map_err(|e| Error::new("IO_ERROR", e))?;
        let worker = assets.path().join("compiler.cjs");
        fs::write(&worker, WORKER)?;
        let input = assets.path().join("request.json");
        fs::write(&input, serde_json::to_vec(request).unwrap())?;
        let mut command = Command::new(self.node()?);
        command
            .arg("--no-warnings")
            .arg(worker)
            .arg(input)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = crate::x2t_task::run_with_time_limit(&mut command, Duration::from_secs(120))
            .map_err(|e| Error::new("ENGINE_ERROR", e.to_string()))?;
        let value: Value = serde_json::from_slice(&output.stdout).map_err(|_| {
            Error::new(
                "ENGINE_ERROR",
                format!(
                    "HTML compiler returned invalid JSON: {}",
                    String::from_utf8_lossy(&output.stderr)
                ),
            )
        })?;
        if !output.status.success() || value["ok"] != true {
            return Err(error(
                value["error"]["code"].as_str().unwrap_or("ENGINE_ERROR"),
                value["error"]["message"]
                    .as_str()
                    .unwrap_or("HTML compilation failed"),
            ));
        }
        Ok(value["result"].clone())
    }
    pub fn compiler_preview(&self, html: &str, base_dir: Option<&Path>) -> Result<Value> {
        if html.len() as u64 > MAX_HTML {
            return Err(Error::new("INVALID_ARGUMENT", "HTML exceeds 16 MiB"));
        }
        let base = base_dir.map(fs::canonicalize).transpose()?;
        self.compiler_job(&json!({"mode":"preview","html":html,"base_dir":base}))
    }
    pub fn compile_html(&mut self, args: CompileOptions) -> Result<Value> {
        if args.path.is_some() == args.html.is_some() {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "Provide exactly one of path or html",
            ));
        }
        if args.targets.is_empty() || args.targets.iter().any(|t| !TARGETS.contains(&t.as_str())) {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "Targets must be pdf, docx, pptx, xlsx or md",
            ));
        }
        let unique = args
            .targets
            .iter()
            .collect::<std::collections::BTreeSet<_>>();
        if unique.len() != args.targets.len() {
            return Err(Error::new("INVALID_ARGUMENT", "Targets must be unique"));
        }
        if args.output.is_some() && (args.targets.len() != 1 || args.output_dir.is_some()) {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "output is for one target; use output_dir for multiple targets",
            ));
        }
        if let Some(size) = &args.page.size {
            if !["A4", "A3", "Letter"].contains(&size.as_str()) {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    "Page size must be A4, A3 or Letter",
                ));
            }
        }
        if args
            .page
            .orientation
            .as_ref()
            .is_some_and(|s| !(["portrait", "landscape"].contains(&s.as_str())))
        {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "Orientation must be portrait or landscape",
            ));
        }
        if [args.page.width_mm, args.page.height_mm]
            .into_iter()
            .flatten()
            .any(|n| !n.is_finite() || n <= 0.0)
        {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "Page dimensions must be positive finite numbers",
            ));
        }
        let (html, source) = if let Some(path) = &args.path {
            let path =
                fs::canonicalize(path).map_err(|e| Error::new("INPUT_ERROR", e.to_string()))?;
            let mut bytes = Vec::new();
            fs::File::open(&path)?
                .take(MAX_HTML + 1)
                .read_to_end(&mut bytes)?;
            if bytes.len() as u64 > MAX_HTML {
                return Err(Error::new("INPUT_ERROR", "HTML exceeds 16 MiB"));
            }
            let text = String::from_utf8(bytes)
                .map_err(|_| Error::new("INVALID_DOCUMENT", "HTML must be UTF-8"))?;
            (text, Some(path))
        } else {
            (args.html.clone().unwrap(), None)
        };
        if html.len() as u64 > MAX_HTML {
            return Err(Error::new("INVALID_ARGUMENT", "HTML exceeds 16 MiB"));
        }
        let base = args
            .base_dir
            .as_deref()
            .or_else(|| source.as_deref().and_then(Path::parent))
            .map(fs::canonicalize)
            .transpose()?;
        if base.as_ref().is_some_and(|p| !p.is_dir()) {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "base_dir must be a directory",
            ));
        }
        let stem = source
            .as_ref()
            .and_then(|p| p.file_stem())
            .and_then(|v| v.to_str())
            .unwrap_or("document");
        let directory = args.output_dir.clone().unwrap_or_else(|| {
            source
                .as_ref()
                .and_then(|p| p.parent())
                .unwrap_or(Path::new("."))
                .to_path_buf()
        });
        if args.output.is_none() {
            fs::create_dir_all(&directory)
                .map_err(|e| Error::new("OUTPUT_ERROR", e.to_string()))?;
        }
        let mut destinations = Vec::new();
        for target in &args.targets {
            let p = args
                .output
                .clone()
                .unwrap_or_else(|| directory.join(format!("{stem}.{target}")));
            let destination = if p
                .extension()
                .and_then(|v| v.to_str())
                .map(str::to_ascii_lowercase)
                .as_deref()
                != Some(target.as_str())
            {
                Err(Error::new(
                    "INVALID_ARGUMENT",
                    "Output extension must match its target",
                ))
            } else {
                output::destination(&p, args.overwrite)
            };
            destinations.push(destination);
        }
        let mut font_warning = None;
        let fonts = match self.fonts_list() {
            Ok(v) => v["families"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|f| f["family"].as_str().map(str::to_owned))
                .collect::<Vec<_>>(),
            Err(e) => {
                font_warning = Some(e);
                Vec::new()
            }
        };
        let work = scratch().map_err(|e| Error::new("IO_ERROR", e))?;
        let reply=self.compiler_job(&json!({"mode":"compile","html":html.trim_start_matches('\u{feff}'),"targets":args.targets,"base_dir":base,"page":args.page,"work":work.path(),"helper":self.compiler_helper(),"installed_fonts":fonts}))?;
        let mut results = Vec::new();
        let mut succeeded = 0;
        for ((target, destination), produced) in args.targets.iter().zip(destinations).zip(
            reply["results"]
                .as_array()
                .ok_or_else(|| Error::new("ENGINE_ERROR", "Missing compiler target results"))?,
        ) {
            let mut item = produced.clone();
            let published = (|| -> Result<PathBuf> {
                let destination = destination?;
                if produced["ok"] != true {
                    return Err(error(
                        produced["error"]["code"].as_str().unwrap_or("ENGINE_ERROR"),
                        produced["error"]["message"]
                            .as_str()
                            .unwrap_or("Target compilation failed"),
                    ));
                }
                let staged = work.path().join(format!("publish.{target}"));
                if let Some(parts) = produced["parts"].as_array() {
                    let directory = work.path().join(produced["directory"].as_str().unwrap());
                    let file = fs::File::create(&staged)?;
                    let mut zip = zip::ZipWriter::new(file);
                    let options = zip::write::SimpleFileOptions::default()
                        .compression_method(zip::CompressionMethod::Deflated);
                    for part in parts {
                        let name = part
                            .as_str()
                            .ok_or_else(|| Error::new("ENGINE_ERROR", "Invalid package part"))?;
                        if Path::new(name)
                            .components()
                            .any(|c| !matches!(c, std::path::Component::Normal(_)))
                        {
                            return Err(Error::new("ENGINE_ERROR", "Invalid package part path"));
                        }
                        zip.start_file(name, options)
                            .map_err(|e| Error::new("ENGINE_ERROR", e.to_string()))?;
                        std::io::copy(&mut fs::File::open(directory.join(name))?, &mut zip)?;
                    }
                    zip.finish()
                        .map_err(|e| Error::new("ENGINE_ERROR", e.to_string()))?;
                } else {
                    let source = work.path().join(
                        produced["file"]
                            .as_str()
                            .ok_or_else(|| Error::new("ENGINE_ERROR", "No output file"))?,
                    );
                    fs::copy(source, &staged)?;
                }
                output::publish(&staged, &destination, args.overwrite)?;
                Ok(destination)
            })();
            let object = item.as_object_mut().unwrap();
            for key in ["file", "directory", "parts"] {
                object.remove(key);
            }
            match published {
                Ok(path) => {
                    succeeded += 1;
                    object.insert("ok".into(), json!(true));
                    object.insert("path".into(), json!(path));
                    object.insert("format".into(), json!(target));
                    object.insert("size_bytes".into(), json!(fs::metadata(&path)?.len()));
                }
                Err(e) => {
                    object.insert("ok".into(), json!(false));
                    object.insert("error".into(), json!(e));
                    object.insert("exit_code".into(), json!(e.exit_code()));
                }
            }
            results.push(item);
        }
        let failed = args.targets.len() - succeeded;
        let status = if failed == 0 {
            "success"
        } else if succeeded > 0 {
            "partial"
        } else {
            "failed"
        };
        Ok(
            json!({"spec_version":reply["spec_version"],"status":status,"succeeded":succeeded,"failed":failed,"results":results,"warnings":reply["warnings"],"missing_fonts":reply["missing_fonts"],"font_scan_error":font_warning}),
        )
    }
}
