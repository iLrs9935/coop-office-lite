use crate::document_engine::{
    protocol::{envelope, Error, Request},
    Engine as Automation,
};
use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};

const PROTOCOL_VERSION: &str = "2025-11-25";
const SUPPORTED_VERSIONS: &[&str] = &[PROTOCOL_VERSION, "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_LINE: usize = 20 * 1024 * 1024;

pub fn serve(automation: &mut Automation, version: &str) -> Result<(), String> {
    serve_io(automation, version, io::stdin().lock(), io::stdout().lock())
        .map_err(|error| error.to_string())
}

fn serve_io(
    automation: &mut Automation,
    version: &str,
    mut input: impl BufRead,
    mut output: impl Write,
) -> io::Result<()> {
    let mut session = Session {
        version,
        protocol: None,
        ready: false,
    };
    let mut line = Vec::new();
    while input
        .by_ref()
        .take((MAX_LINE + 1) as u64)
        .read_until(b'\n', &mut line)?
        != 0
    {
        if line.len() > MAX_LINE {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "MCP message exceeds 20 MiB",
            ));
        }
        let response = match serde_json::from_slice::<Value>(&line) {
            Ok(message) => session.handle(automation, &message),
            Err(_) => Some(error(&Value::Null, -32700, "Parse error")),
        };
        if let Some(response) = response {
            serde_json::to_writer(&mut output, &response)?;
            output.write_all(b"\n")?;
            output.flush()?;
        }
        line.clear();
    }
    Ok(())
}

struct Session<'a> {
    version: &'a str,
    protocol: Option<&'a str>,
    ready: bool,
}

impl Session<'_> {
    fn handle(&mut self, automation: &mut Automation, message: &Value) -> Option<Value> {
        let id = message.get("id");
        let method = message.get("method").and_then(Value::as_str);
        if message.get("jsonrpc").and_then(Value::as_str) != Some("2.0")
            || method.is_none()
            || id.is_some_and(|id| !(id.is_string() || id.is_i64() || id.is_u64()))
        {
            return Some(error(&Value::Null, -32600, "Invalid request"));
        }
        let method = method?;
        let Some(id) = id else {
            if method == "notifications/initialized" && self.protocol.is_some() {
                self.ready = true;
            }
            return None;
        };
        let params = message.get("params").unwrap_or(&Value::Null);
        let result = match method {
            "initialize" => {
                if self.protocol.is_some() {
                    return Some(error(id, -32600, "Already initialized"));
                }
                let Some(requested) = params.get("protocolVersion").and_then(Value::as_str) else {
                    return Some(error(id, -32602, "Missing protocolVersion"));
                };
                let protocol = SUPPORTED_VERSIONS
                    .iter()
                    .copied()
                    .find(|version| *version == requested)
                    .unwrap_or(PROTOCOL_VERSION);
                self.protocol = Some(protocol);
                json!({
                    "protocolVersion": protocol,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "colite", "version": self.version}
                })
            }
            "ping" => json!({}),
            _ if !self.ready => return Some(error(id, -32002, "Server is not initialized")),
            "tools/list" => json!({"tools": tool_list()}),
            "tools/call" => {
                let Some(name) = params.get("name").and_then(Value::as_str) else {
                    return Some(error(id, -32602, "Missing tool name"));
                };
                let args = params.get("arguments").unwrap_or(&Value::Null);
                let (operation, legacy) = match name {
                    "document_compile" => ("compile", false),
                    "document_compile_spec" => ("compile_spec", false),
                    "document_inspect" => ("info", false),
                    "document_read" => ("extract", false),
                    "document_convert" => ("convert", false),
                    "document_render" => ("render", false),
                    "pdf_merge" => ("pdf_merge", false),
                    "pdf_extract" => ("pdf_extract", false),
                    "pdf_objects" => ("pdf_objects", false),
                    "font_inspect" => ("font_inspect", false),
                    "fonts_list" => ("fonts_list", false),
                    "system_doctor" => ("doctor", false),
                    "system_capabilities" => ("capabilities", false),
                    "list_formats" => ("formats", true),
                    "inspect_document" => ("info", true),
                    "convert_document" => ("convert", true),
                    "extract_text" => ("extract", true),
                    _ => return Some(error(id, -32602, "Unknown tool")),
                };
                let response =
                    request(operation, args).and_then(|request| automation.execute(request));
                let response = if legacy {
                    response.map(|value| {
                        if name == "extract_text" {
                            json!({"text":value["text"]})
                        } else {
                            value
                        }
                    })
                } else {
                    Ok(envelope(operation, response))
                };
                tool_result(response, self.protocol != Some("2024-11-05"))
            }
            _ => return Some(error(id, -32601, "Method not found")),
        };
        Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
    }
}

fn request(operation: &str, args: &Value) -> Result<Request, Error> {
    let mut arguments = match args {
        Value::Null => serde_json::Map::new(),
        Value::Object(values) => values.clone(),
        _ => {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "Tool arguments must be an object",
            ))
        }
    };
    if arguments.contains_key("operation") {
        return Err(Error::new("INVALID_ARGUMENT", "Tool selects its operation"));
    }
    for key in ["path", "input", "output", "output_dir", "base_dir"] {
        if let Some(value) = arguments.get(key) {
            if !value
                .as_str()
                .is_some_and(|path| std::path::Path::new(path).is_absolute())
            {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    format!("{key} must be an absolute local path"),
                ));
            }
        }
    }
    if let Some(inputs) = arguments.get("inputs").and_then(Value::as_array) {
        if inputs.iter().any(|input| {
            !input
                .as_str()
                .is_some_and(|path| std::path::Path::new(path).is_absolute())
        }) {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "inputs must contain absolute local paths",
            ));
        }
    }
    arguments.insert("operation".into(), json!(operation));
    serde_json::from_value(Value::Object(arguments))
        .map_err(|error| Error::new("INVALID_ARGUMENT", error.to_string()))
}

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

fn tool_result(result: Result<Value, Error>, structured: bool) -> Value {
    match result {
        Ok(value) => {
            let text = value
                .get("text")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| value.to_string());
            let mut response = json!({"content": [{"type": "text", "text": text}], "isError": value.get("ok")==Some(&Value::Bool(false))});
            if structured {
                response["structuredContent"] = value;
            }
            response
        }
        Err(error) => {
            json!({"content": [{"type": "text", "text": serde_json::to_string(&error).unwrap()}], "isError": true})
        }
    }
}

pub(crate) fn tool_list() -> Value {
    fn schema(properties: Value, required: &[&str]) -> Value {
        json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})
    }
    fn tool(name: &str, description: &str, schema: Value, read: bool) -> Value {
        json!({"name":name,"description":description,"inputSchema":schema,
            "annotations":{"readOnlyHint":read,"destructiveHint":!read,"openWorldHint":false}})
    }
    let path = json!({"type":"string","description":"Absolute local file path"});
    let boolean = json!({"type":"boolean","default":false});
    let pages = json!({"type":"string","description":"One-based pages, for example 1,3-5. Order is preserved."});
    let read = schema(json!({"path":path,"pages":pages}), &["path"]);
    let info = schema(json!({"path":path,"layout":boolean}), &["path"]);
    let convert = schema(
        json!({"input":path,"output":path,"overwrite":boolean}),
        &["input", "output"],
    );
    json!([
        tool("document_compile","Compile local HTML to one or more pdf/docx/pptx/xlsx/md outputs using the shared offline compiler. Provide exactly one of path or html. Per-target results retain successful outputs on partial failure.",
            schema(json!({"path":path,"html":{"type":"string","description":"UTF-8 HTML source, alternatively to path"},"targets":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","enum":["pdf","docx","pptx","xlsx","md"]}},"output":path,"output_dir":path,"base_dir":path,"overwrite":boolean,"page":{"type":"object","additionalProperties":false,"properties":{"size":{"type":"string","enum":["A4","A3","Letter"]},"orientation":{"type":"string","enum":["portrait","landscape"]},"margin":{"type":"string"},"width_mm":{"type":"number"},"height_mm":{"type":"number"}}}}),&["targets"]),false),
        tool("document_compile_spec","Get versioned compiler HTML/CSS capabilities, extensions and a minimal example. Use target for a compact guide; example loads an installed example template.",schema(json!({"target":{"type":"string","enum":["pdf","docx","pptx","xlsx","md"]},"example":{"type":"string","enum":["report","document","presentation","spreadsheet","markdown","comprehensive"]}}),&[]),true),
        tool("document_inspect","Read format, size, properties and page count. layout=true computes Office page count.",info.clone(),true),
        tool("document_read","Read Office structure, cells and formulas, Markdown or selected PDF text pages.",read,true),
        tool("document_convert","Convert Office files locally, preserving the source by default.",convert.clone(),false),
        tool("document_render","Render Office or PDF pages to PNG in a new directory.",
            schema(json!({"path":path,"output":path,"dpi":{"type":"integer","minimum":36,"maximum":600,"default":150},"pages":pages}),&["path","output"]),false),
        tool("pdf_merge","Merge two or more PDFs in input order.",
            schema(json!({"inputs":{"type":"array","items":path,"minItems":2},"output":path,"overwrite":boolean}),&["inputs","output"]),false),
        tool("pdf_extract","Save selected PDF pages to a PDF.",
            schema(json!({"path":path,"output":path,"pages":pages,"overwrite":boolean}),&["path","output","pages"]),false),
        tool("pdf_objects","Enumerate objects recognized by the existing PDF engine, including type, text and geometry in mm. IDs are scoped to the exact document SHA-256 and scan. This is read-only; complex content may not be editable.",
            schema(json!({"path":path,"pages":pages}),&["path"]),true),
        tool("font_inspect","Find declared Office fonts and missing installed families; report unresolved theme references.",
            schema(json!({"path":path}),&["path"]),true),
        tool("fonts_list","List font families and files visible to x2t.",schema(json!({}),&[]),true),
        tool("system_doctor","Check converter, font scan, PDF runtime and packaged resources.",schema(json!({}),&[]),true),
        tool("system_capabilities","Report available operations, dependencies and limits.",schema(json!({}),&[]),true),
        tool("list_formats","List supported conversion formats.",schema(json!({}),&[]),true),
        tool("inspect_document","Compatibility alias for document_inspect.",info,true),
        tool("convert_document","Compatibility alias for document_convert.",convert,false),
        tool("extract_text","Compatibility alias returning plain text.",
            schema(json!({"path":path}),&["path"]),true)
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stdio_negotiates_lists_and_calls_without_replying_to_notifications() {
        let folder = tempfile::tempdir().unwrap();
        let document = folder.path().join("日本語.md");
        std::fs::write(&document, "简体、繁體、日本語、한국어").unwrap();
        let requests = [
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}),
            json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
            json!({"jsonrpc":"2.0","id":"tools","method":"tools/list"}),
            json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"extract_text","arguments":{"path":document}}}),
            json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"inspect_document","arguments":{"path":"relative.docx"}}}),
        ];
        let input = requests
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        let mut output = Vec::new();
        let mut automation = Automation::new(Err("No converter needed".into()), None, "1".into());
        serve_io(&mut automation, "1", input.as_bytes(), &mut output).unwrap();
        let replies = String::from_utf8(output)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(replies.len(), 4);
        assert_eq!(replies[0]["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(replies[0]["result"]["serverInfo"]["name"], "colite");
        assert_eq!(replies[1]["id"], "tools");
        assert!(replies[1]["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|tool| tool["name"] == "document_render"));
        assert_eq!(
            replies[2]["result"]["structuredContent"]["text"],
            "简体、繁體、日本語、한국어"
        );
        assert_eq!(replies[3]["result"]["isError"], true);
    }
}
