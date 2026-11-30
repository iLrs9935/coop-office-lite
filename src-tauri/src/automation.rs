// Command-line adapter. Document operations live in document_engine.
use crate::document_engine::{
    protocol::{envelope, Error, Request, Result},
    Engine,
};
use serde_json::{json, Value};
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};

pub type Automation = Engine;
const USAGE: &str = "COLite
Usage:
  colite compile <file.html|-> --to pdf,docx,pptx,xlsx,md [-o file | --output-dir dir]
  colite spec [--target pdf|docx|pptx|xlsx|md] [--format json]
  colite open <file>
  colite info <file> [--layout] [--json]
  colite extract <file> [--pages 1-5] [--format json|text]
  colite convert <file> --to pdf [-o output.pdf] [--overwrite]
  colite convert <input> <output> [--json] [--overwrite]
  colite render <file> [--dpi 150] [--pages 1-5] [-o new-directory]
  colite pdf merge <a.pdf> <b.pdf> -o result.pdf [--overwrite]
  colite pdf split <file.pdf> --pages 1-5 [-o result.pdf] [--overwrite]
  colite pdf objects <file.pdf> [--pages 1-5] [--json]
  colite fonts list [--json]
  colite fonts inspect <file> [--json]
  colite doctor [--json]
  colite capabilities [--json]
  colite request --input request.json
  colite batch --input requests.json
  colite mcp serve --stdio
  colite --help | --version
JSON input '-' reads stdin. Batch input is an array of operation requests.
Existing inspect, extract-text, formats and mcp commands remain available.
Exit codes: 0 success, 2 arguments, 3 input, 4 unavailable, 5 engine/I/O,
6 output conflict, 7 partial batch failure. Operations never prompt.";

pub enum Launch {
    Desktop(Vec<String>),
    Headless(Vec<OsString>),
}

pub fn launch(args: Vec<OsString>) -> std::result::Result<Launch, String> {
    let Some(first) = args.first() else {
        return Ok(Launch::Desktop(Vec::new()));
    };
    if first == "open" {
        if args.len() != 2 {
            return Err("Usage: colite open <file>".into());
        }
        let path = std::fs::canonicalize(&args[1]).map_err(|error| error.to_string())?;
        return Ok(Launch::Desktop(vec![path.to_string_lossy().into_owned()]));
    }
    let flag = first.to_string_lossy();
    let gui_flag = [
        "--new-window",
        "--from-template",
        "--system-title-bar",
        "--no-title-bar",
    ]
    .contains(&flag.as_ref());
    // File associations keep working. Unknown subcommands terminate headlessly.
    let file = Path::new(first);
    let association = file
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|extension| {
            let extension = extension.to_ascii_lowercase();
            crate::x2t_task::CONVERTED_EXTENSIONS.contains(&extension.as_str())
                || ["pdf", "md", "markdown", "html", "htm"].contains(&extension.as_str())
        });
    if gui_flag || file.is_file() || association && !flag.starts_with('-') {
        return args
            .into_iter()
            .map(|arg| {
                arg.into_string()
                    .map_err(|_| "Launch argument is not Unicode".into())
            })
            .collect::<std::result::Result<_, _>>()
            .map(Launch::Desktop);
    }
    Ok(Launch::Headless(args))
}

#[derive(Default)]
struct Arguments {
    values: Vec<String>,
    flags: std::collections::BTreeMap<String, String>,
    json: bool,
    overwrite: bool,
    layout: bool,
}

impl Arguments {
    fn parse(args: &[OsString]) -> Result<Self> {
        let mut result = Self::default();
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            let arg = arg
                .to_str()
                .ok_or_else(|| Error::new("INVALID_ARGUMENT", "Argument is not valid Unicode"))?;
            match arg {
                "--json" => result.json = true,
                "--overwrite" => result.overwrite = true,
                "--layout" => result.layout = true,
                "--landscape" => {
                    result
                        .flags
                        .insert("--orientation".into(), "landscape".into());
                }
                "-" => result.values.push("-".into()),
                "--to" | "-o" | "--output" | "--dpi" | "--pages" | "--format" | "--input"
                | "--output-dir" | "--base-dir" | "--page-size" | "--orientation" | "--margin"
                | "--page-width" | "--page-height" | "--target" | "--example" => {
                    let value = args
                        .next()
                        .and_then(|value| value.to_str())
                        .ok_or_else(|| {
                            Error::new("INVALID_ARGUMENT", format!("{arg} requires a value"))
                        })?;
                    let name = if arg == "-o" { "--output" } else { arg };
                    if result.flags.insert(name.into(), value.into()).is_some() {
                        return Err(Error::new(
                            "INVALID_ARGUMENT",
                            format!("Repeated option {arg}"),
                        ));
                    }
                }
                "--" => {
                    for value in args {
                        result.values.push(
                            value
                                .to_str()
                                .ok_or_else(|| {
                                    Error::new("INVALID_ARGUMENT", "Path is not Unicode")
                                })?
                                .into(),
                        );
                    }
                    break;
                }
                value if value.starts_with('-') => {
                    return Err(Error::new(
                        "INVALID_ARGUMENT",
                        format!("Unknown option {value}"),
                    ))
                }
                value => result.values.push(value.into()),
            }
        }
        Ok(result)
    }
    fn only(&self, allowed: &[&str], overwrite: bool, layout: bool) -> Result<()> {
        if self
            .flags
            .keys()
            .any(|name| !allowed.contains(&name.as_str()))
            || self.overwrite && !overwrite
            || self.layout && !layout
        {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "Option is not supported by this command",
            ));
        }
        Ok(())
    }
    fn one(&self) -> Result<PathBuf> {
        if self.values.len() != 1 {
            return Err(Error::new("INVALID_ARGUMENT", "Expected one input file"));
        }
        Ok(PathBuf::from(&self.values[0]))
    }
    fn output(&self, default: PathBuf) -> PathBuf {
        self.flags
            .get("--output")
            .map(PathBuf::from)
            .unwrap_or(default)
    }
}

impl Engine {
    pub fn cli(&mut self, args: &[OsString]) -> Result<i32> {
        let command = args
            .first()
            .and_then(|arg| arg.to_str())
            .unwrap_or("--help");
        if ["--help", "-h", "help"].contains(&command) {
            println!("{USAGE}");
            return Ok(0);
        }
        if ["--version", "-V"].contains(&command) {
            println!("COLite {}", self.version());
            return Ok(0);
        }
        if command == "compile" && args.iter().skip(1).any(|a| a == "--help" || a == "-h") {
            println!("colite compile <file.html|-> --to pdf,docx,pptx,xlsx,md [-o file | --output-dir dir] [--base-dir dir] [--page-size A4|A3|Letter] [--orientation portrait|landscape] [--margin 15mm] [--page-width mm --page-height mm] [--overwrite] [--json]\nUse colite spec --target <format> for the versioned HTML/CSS guide.");
            return Ok(0);
        }
        if command == "mcp" {
            let tail = args[1..]
                .iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect::<Vec<_>>();
            if ![
                Vec::<String>::new(),
                vec!["serve".into()],
                vec!["serve".into(), "--stdio".into()],
            ]
            .contains(&tail)
            {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    "Usage: colite mcp serve --stdio",
                ));
            }
            let version = self.version().to_owned();
            crate::mcp::serve(self, &version).map_err(|error| Error::new("IO_ERROR", error))?;
            return Ok(0);
        }
        let subcommand = if command == "pdf" || command == "fonts" {
            args.get(1).and_then(|value| value.to_str()).unwrap_or("")
        } else {
            ""
        };
        let offset = if subcommand.is_empty() { 1 } else { 2 };
        let parsed = Arguments::parse(&args[offset..])?;
        if command == "request" || command == "batch" {
            parsed.only(&["--input"], false, false)?;
            if !parsed.values.is_empty() {
                return Err(Error::new("INVALID_ARGUMENT", "JSON commands take --input"));
            }
            let input = parsed
                .flags
                .get("--input")
                .ok_or_else(|| Error::new("INVALID_ARGUMENT", "--input is required"))?;
            let mut bytes = Vec::new();
            if input == "-" {
                std::io::stdin()
                    .take(16 * 1024 * 1024 + 1)
                    .read_to_end(&mut bytes)?;
            } else {
                std::fs::File::open(input)
                    .map_err(|error| Error::new("INPUT_ERROR", error.to_string()))?
                    .take(16 * 1024 * 1024 + 1)
                    .read_to_end(&mut bytes)?;
            }
            if bytes.len() > 16 * 1024 * 1024 {
                return Err(Error::new("INVALID_ARGUMENT", "JSON input exceeds 16 MiB"));
            }
            let input: Value = serde_json::from_slice(&bytes)
                .map_err(|error| Error::new("INVALID_ARGUMENT", error.to_string()))?;
            if command == "request" {
                let request: Request = serde_json::from_value(input)
                    .map_err(|error| Error::new("INVALID_ARGUMENT", error.to_string()))?;
                return self.print_request(request, false, false);
            }
            let jobs = input
                .as_array()
                .ok_or_else(|| Error::new("INVALID_ARGUMENT", "Batch input must be an array"))?;
            let mut results = Vec::new();
            let mut failed = 0;
            for job in jobs {
                let parsed = serde_json::from_value::<Request>(job.clone())
                    .map_err(|error| Error::new("INVALID_ARGUMENT", error.to_string()));
                let result = match parsed {
                    Ok(request) => {
                        let name = request.name();
                        envelope(name, self.execute(request))
                    }
                    Err(error) => envelope("invalid_request", Err(error)),
                };
                if result["ok"] != true {
                    failed += 1;
                }
                results.push(result);
            }
            println!(
                "{}",
                json!({"schema_version":1,"operation":"batch","ok":failed==0,"results":results,"failed":failed,"succeeded":jobs.len()-failed})
            );
            return Ok(if failed == 0 { 0 } else { 7 });
        }
        if command == "spec" {
            parsed.only(&["--target", "--format", "--example"], false, false)?;
            if !parsed.values.is_empty()
                || parsed
                    .flags
                    .get("--format")
                    .is_some_and(|v| v != "json" && v != "md")
            {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    "Usage: colite spec [--target format] [--format json|md]",
                ));
            }
            let value = self.compiler_spec(
                parsed.flags.get("--target").map(String::as_str),
                parsed.flags.get("--example").map(String::as_str),
            )?;
            if parsed.json || parsed.flags.get("--format").is_some_and(|v| v == "json") {
                println!("{}", value);
            } else {
                println!("{}", crate::document_engine::compiler::human_spec(&value));
            }
            return Ok(0);
        }
        let pages = parsed.flags.get("--pages").cloned();
        let request = match (command, subcommand) {
            ("compile", "") => {
                parsed.only(
                    &[
                        "--to",
                        "--output",
                        "--output-dir",
                        "--base-dir",
                        "--page-size",
                        "--orientation",
                        "--margin",
                        "--page-width",
                        "--page-height",
                    ],
                    true,
                    false,
                )?;
                let input = parsed.one()?;
                let targets = parsed
                    .flags
                    .get("--to")
                    .ok_or_else(|| Error::new("INVALID_ARGUMENT", "compile requires --to"))?
                    .split(',')
                    .map(|s| s.trim().to_ascii_lowercase())
                    .collect();
                let (path, html) = if input == Path::new("-") {
                    let mut text = String::new();
                    std::io::stdin()
                        .take(16 * 1024 * 1024 + 1)
                        .read_to_string(&mut text)
                        .map_err(|e| Error::new("INVALID_DOCUMENT", e.to_string()))?;
                    (None, Some(text))
                } else {
                    (Some(input), None)
                };
                let number = |name: &str| -> Result<Option<f64>> {
                    parsed
                        .flags
                        .get(name)
                        .map(|v| {
                            v.parse::<f64>().map_err(|_| {
                                Error::new(
                                    "INVALID_ARGUMENT",
                                    format!("Invalid numeric option {name}"),
                                )
                            })
                        })
                        .transpose()
                };
                Request::Compile {
                    path,
                    html,
                    targets,
                    output: parsed.flags.get("--output").map(PathBuf::from),
                    output_dir: parsed.flags.get("--output-dir").map(PathBuf::from),
                    base_dir: parsed.flags.get("--base-dir").map(PathBuf::from),
                    page: crate::document_engine::compiler::PageOptions {
                        size: parsed.flags.get("--page-size").cloned(),
                        orientation: parsed.flags.get("--orientation").cloned(),
                        margin: parsed.flags.get("--margin").cloned(),
                        width_mm: number("--page-width")?,
                        height_mm: number("--page-height")?,
                    },
                    overwrite: parsed.overwrite,
                }
            }
            ("info" | "inspect", "") => {
                parsed.only(&[], false, true)?;
                Request::Info {
                    path: parsed.one()?,
                    layout: parsed.layout,
                }
            }
            ("extract" | "extract-text", "") => {
                parsed.only(&["--pages", "--format"], false, false)?;
                if parsed
                    .flags
                    .get("--format")
                    .is_some_and(|format| format != "json" && format != "text")
                {
                    return Err(Error::new(
                        "INVALID_ARGUMENT",
                        "Extract format must be json or text",
                    ));
                }
                Request::Extract {
                    path: parsed.one()?,
                    pages,
                }
            }
            ("convert", "") => {
                parsed.only(&["--to", "--output"], true, false)?;
                if parsed.values.is_empty() || parsed.values.len() > 2 {
                    return Err(Error::new(
                        "INVALID_ARGUMENT",
                        "Convert expects input and output or --to",
                    ));
                }
                let input = PathBuf::from(&parsed.values[0]);
                let output = if parsed.values.len() == 2 {
                    if parsed.flags.contains_key("--output") {
                        return Err(Error::new("INVALID_ARGUMENT", "Output was specified twice"));
                    }
                    PathBuf::from(&parsed.values[1])
                } else {
                    let format = parsed.flags.get("--to").ok_or_else(|| {
                        Error::new("INVALID_ARGUMENT", "Convert needs an output or --to format")
                    })?;
                    if ![
                        "pdf", "docx", "odt", "rtf", "txt", "xlsx", "ods", "csv", "pptx", "odp",
                    ]
                    .contains(&format.as_str())
                    {
                        return Err(Error::new(
                            "UNSUPPORTED_FORMAT",
                            "Unsupported conversion format",
                        ));
                    }
                    parsed.output(input.with_extension(format))
                };
                if let Some(format) = parsed.flags.get("--to") {
                    if output
                        .extension()
                        .and_then(|v| v.to_str())
                        .map(str::to_lowercase)
                        .as_deref()
                        != Some(format)
                    {
                        return Err(Error::new(
                            "INVALID_ARGUMENT",
                            "Output extension does not match --to",
                        ));
                    }
                }
                Request::Convert {
                    input,
                    output,
                    overwrite: parsed.overwrite,
                }
            }
            ("render", "") => {
                parsed.only(&["--dpi", "--pages", "--output"], false, false)?;
                let path = parsed.one()?;
                let output = parsed.output(path.with_extension("pages"));
                let dpi = parsed
                    .flags
                    .get("--dpi")
                    .map(|value| value.parse::<u32>())
                    .transpose()
                    .map_err(|_| Error::new("INVALID_ARGUMENT", "DPI must be a positive integer"))?
                    .unwrap_or(150);
                Request::Render {
                    path,
                    output,
                    dpi,
                    pages,
                }
            }
            ("pdf", "objects") => {
                parsed.only(&["--pages"], false, false)?;
                Request::PdfObjects { path: parsed.one()?, pages }
            }
            ("pdf", "merge") => {
                parsed.only(&["--output"], true, false)?;
                let output = parsed
                    .flags
                    .get("--output")
                    .ok_or_else(|| Error::new("INVALID_ARGUMENT", "PDF merge requires -o"))?;
                Request::PdfMerge {
                    inputs: parsed.values.iter().map(PathBuf::from).collect(),
                    output: PathBuf::from(output),
                    overwrite: parsed.overwrite,
                }
            }
            ("pdf", "split" | "extract") => {
                parsed.only(&["--output", "--pages"], true, false)?;
                let path = parsed.one()?;
                let output = parsed.output(path.with_file_name(format!(
                    "{}-pages.pdf",
                    path.file_stem().unwrap_or_default().to_string_lossy()
                )));
                Request::PdfExtract {
                    path,
                    output,
                    pages: pages.ok_or_else(|| {
                        Error::new("INVALID_ARGUMENT", "PDF split requires --pages")
                    })?,
                    overwrite: parsed.overwrite,
                }
            }
            ("fonts", "list") => {
                parsed.only(&[], false, false)?;
                if !parsed.values.is_empty() {
                    return Err(Error::new("INVALID_ARGUMENT", "Fonts list takes no paths"));
                }
                Request::FontsList {}
            }
            ("fonts", "inspect") => {
                parsed.only(&[], false, false)?;
                Request::FontInspect {
                    path: parsed.one()?,
                }
            }
            ("doctor" | "capabilities" | "formats", "") => {
                parsed.only(&[], false, false)?;
                if !parsed.values.is_empty() {
                    return Err(Error::new(
                        "INVALID_ARGUMENT",
                        "This command takes no paths",
                    ));
                }
                match command {
                    "doctor" => Request::Doctor {},
                    "capabilities" => Request::Capabilities {},
                    _ => Request::Formats {},
                }
            }
            _ => {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    format!("Unknown command. Run colite --help. {command} {subcommand}"),
                ))
            }
        };
        let text = command == "extract-text"
            || parsed.flags.get("--format").map(String::as_str) == Some("text");
        let legacy = !parsed.json
            && (command == "inspect"
                || command == "formats"
                || command == "convert"
                    && parsed.values.len() == 2
                    && parsed.flags.is_empty()
                    && !parsed.overwrite);
        self.print_request(request, text, legacy)
    }

    fn print_request(&mut self, request: Request, text: bool, legacy: bool) -> Result<i32> {
        let name = request.name();
        let value = self.execute(request)?;
        let exit = if name == "compile" && value["failed"].as_u64().unwrap_or(0) > 0 {
            if value["succeeded"].as_u64().unwrap_or(0) > 0 {
                7
            } else {
                value["results"]
                    .as_array()
                    .and_then(|v| v.first())
                    .and_then(|v| v["exit_code"].as_i64())
                    .unwrap_or(5) as i32
            }
        } else if name == "doctor" && value["healthy"] != true {
            4
        } else {
            0
        };
        if text {
            print!("{}", value["text"].as_str().unwrap_or(""));
        } else if legacy {
            println!("{value}");
        } else {
            println!("{}", envelope(name, Ok(value)));
        }
        Ok(exit)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_commands_and_flags_never_start_the_desktop() {
        for value in [
            "unknown",
            "unknown.command",
            "--unsupported",
            "mcp",
            "convert",
        ] {
            assert!(matches!(
                launch(vec![value.into()]).unwrap(),
                Launch::Headless(_)
            ));
        }
        assert!(matches!(
            launch(vec!["report.docx".into()]).unwrap(),
            Launch::Desktop(_)
        ));
    }

    #[test]
    fn duplicate_outputs_and_unknown_options_fail_before_processing() {
        assert!(Arguments::parse(&[
            "-o".into(),
            "one.pdf".into(),
            "--output".into(),
            "two.pdf".into()
        ])
        .is_err());
        assert!(Arguments::parse(&["--stdio".into()]).is_err());
    }
}
