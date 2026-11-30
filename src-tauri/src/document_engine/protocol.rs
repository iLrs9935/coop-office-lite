use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Serialize)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
}

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn exit_code(&self) -> i32 {
        match self.code {
            "INVALID_ARGUMENT" => 2,
            "INPUT_ERROR" | "INVALID_DOCUMENT" => 3,
            "UNSUPPORTED_FORMAT" | "DEPENDENCY_UNAVAILABLE" => 4,
            "OUTPUT_CONFLICT" | "OUTPUT_ERROR" => 6,
            _ => 5,
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(error: std::io::Error) -> Self {
        Self::new("IO_ERROR", error.to_string())
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Compile {
        path: Option<PathBuf>,
        html: Option<String>,
        targets: Vec<String>,
        output: Option<PathBuf>,
        output_dir: Option<PathBuf>,
        base_dir: Option<PathBuf>,
        #[serde(default)]
        page: super::compiler::PageOptions,
        #[serde(default)]
        overwrite: bool,
    },
    CompileSpec {
        target: Option<String>,
        example: Option<String>,
    },
    CompilerPreview {
        html: String,
        base_dir: Option<PathBuf>,
    },
    Info {
        path: PathBuf,
        #[serde(default)]
        layout: bool,
    },
    Extract {
        path: PathBuf,
        #[serde(default)]
        pages: Option<String>,
    },
    Convert {
        input: PathBuf,
        output: PathBuf,
        #[serde(default)]
        overwrite: bool,
    },
    Render {
        path: PathBuf,
        output: PathBuf,
        #[serde(default = "default_dpi")]
        dpi: u32,
        #[serde(default)]
        pages: Option<String>,
    },
    PdfMerge {
        inputs: Vec<PathBuf>,
        output: PathBuf,
        #[serde(default)]
        overwrite: bool,
    },
    PdfExtract {
        path: PathBuf,
        output: PathBuf,
        pages: String,
        #[serde(default)]
        overwrite: bool,
    },
    PdfObjects {
        path: PathBuf,
        pages: Option<String>,
    },
    FontsList {},
    FontInspect {
        path: PathBuf,
    },
    Doctor {},
    Capabilities {},
    Formats {},
}

pub fn default_dpi() -> u32 {
    150
}

impl Request {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Compile { .. } => "compile",
            Self::CompileSpec { .. } => "compile_spec",
            Self::CompilerPreview { .. } => "compiler_preview",
            Self::Info { .. } => "info",
            Self::Extract { .. } => "extract",
            Self::Convert { .. } => "convert",
            Self::Render { .. } => "render",
            Self::PdfMerge { .. } => "pdf_merge",
            Self::PdfExtract { .. } => "pdf_extract",
            Self::PdfObjects { .. } => "pdf_objects",
            Self::FontsList {} => "fonts_list",
            Self::FontInspect { .. } => "font_inspect",
            Self::Doctor {} => "doctor",
            Self::Capabilities {} => "capabilities",
            Self::Formats {} => "formats",
        }
    }
}

pub fn envelope(operation: &str, result: Result<Value>) -> Value {
    match result {
        Ok(value) => {
            if operation == "compile" && value["failed"].as_u64().unwrap_or(0) > 0 {
                return json!({"schema_version":1,"operation":operation,"ok":false,"result":value,"error":{"code":if value["succeeded"].as_u64().unwrap_or(0)>0 {"PARTIAL_FAILURE"}else{"COMPILE_FAILED"},"message":"One or more compile targets failed; successful outputs are retained"}});
            }
            json!({"schema_version": 1, "operation": operation, "ok": true, "result": value})
        }
        Err(error) => {
            json!({"schema_version": 1, "operation": operation, "ok": false, "error": error})
        }
    }
}

/// Page numbers in public interfaces are one-based, ordered, and unique.
pub fn pages(selection: Option<&str>, count: usize) -> Result<Vec<usize>> {
    if count == 0 {
        return Err(Error::new(
            "INVALID_DOCUMENT",
            "The document contains no pages",
        ));
    }
    let Some(selection) = selection else {
        return Ok((0..count).collect());
    };
    let mut pages = Vec::new();
    for field in selection.split(',') {
        let field = field.trim();
        let (first, last) = field.split_once('-').unwrap_or((field, field));
        let parse = |value: &str| {
            value.trim().parse::<usize>().map_err(|_| {
                Error::new(
                    "INVALID_ARGUMENT",
                    "Pages must use numbers and ranges such as 1,3-5",
                )
            })
        };
        let (first, last) = (parse(first)?, parse(last)?);
        if first == 0 || first > last || last > count {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                format!("Page range {field} is outside 1-{count}"),
            ));
        }
        for page in first..=last {
            if pages.contains(&(page - 1)) {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    "Page selections must not repeat pages",
                ));
            }
            pages.push(page - 1);
        }
    }
    Ok(pages)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_selection_preserves_order_and_rejects_ambiguous_ranges() {
        assert_eq!(pages(Some("3, 1-2"), 3).unwrap(), vec![2, 0, 1]);
        for selection in ["", "0", "4", "2-1", "1,1", "1-2,2", "x", "1-2-3"] {
            assert_eq!(
                pages(Some(selection), 3).unwrap_err().code,
                "INVALID_ARGUMENT"
            );
        }
        assert_eq!(pages(None, 0).unwrap_err().code, "INVALID_DOCUMENT");
    }

    #[test]
    fn requests_reject_unknown_fields_and_require_explicit_overwrite() {
        let request: Request = serde_json::from_value(
            json!({"operation":"convert","input":"a.docx","output":"a.pdf"}),
        )
        .unwrap();
        assert!(matches!(
            request,
            Request::Convert {
                overwrite: false,
                ..
            }
        ));
        assert!(serde_json::from_value::<Request>(
            json!({"operation":"info","path":"a.docx","unexpected":true})
        )
        .is_err());
    }
}
