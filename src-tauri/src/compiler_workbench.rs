//! Desktop adapter. The compiler itself never opens dialogs or requests approval.
use crate::document_engine::{
    compiler::{self, CompileOptions, PageOptions},
    Engine,
};
use crate::file_ops::AppState;
use crate::path_grants::GrantKind;
use serde_json::{json, Value};
use std::{collections::HashSet, fs, io::Read, path::PathBuf, sync::Mutex};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct Context {
    current: Option<PathBuf>,
    base: Option<PathBuf>,
    output: Option<PathBuf>,
    generated: HashSet<PathBuf>,
}
#[derive(Default)]
pub struct WorkbenchState(Mutex<Context>);
fn engine(app: &tauri::AppHandle) -> Engine {
    Engine::new(
        app.path().resource_dir().map_err(|e| e.to_string()),
        crate::app_exe_dir(),
        app.package_info().version.to_string(),
    )
}
fn source(html: &str) -> Result<(), String> {
    if html.len() > 16 * 1024 * 1024 {
        Err("HTML exceeds 16 MiB".into())
    } else {
        Ok(())
    }
}
fn paths(context: &Context) -> Value {
    json!({"path":context.current,"base_dir":context.base,"output_dir":context.output})
}

#[tauri::command]
pub async fn compiler_action(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, WorkbenchState>,
    files: State<'_, AppState>,
    action: String,
    payload: Option<Value>,
) -> Result<Value, String> {
    let payload = payload.unwrap_or(json!({}));
    match action.as_str() {
        "spec" => engine(&app)
            .compiler_spec(payload["target"].as_str(), None)
            .map_err(|e| e.message),
        "example" => {
            let value = engine(&app)
                .compiler_spec(None, Some(payload["name"].as_str().unwrap_or("report")))
                .map_err(|e| e.message)?;
            let mut c = state.0.lock().unwrap();
            c.current = None;
            c.base = value["base_dir"].as_str().map(PathBuf::from);
            Ok(json!({"html":value["html"],"context":paths(&c)}))
        }
        "pick_open" | "open_token" => {
            let selected = if action == "open_token" {
                Some(files.grants.resolve(
                    payload["token"].as_str().ok_or("Missing file token")?,
                    GrantKind::Open,
                )?)
            } else {
                let dialog = window
                    .dialog()
                    .file()
                    .set_parent(&window)
                    .add_filter("HTML", &["html", "htm"]);
                tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_file())
                    .await
                    .map_err(|e| e.to_string())?
                    .and_then(|v| v.into_path().ok())
            };
            let Some(path) = selected else {
                return Ok(Value::Null);
            };
            let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
            if !path
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| ["html", "htm"].contains(&s.to_ascii_lowercase().as_str()))
            {
                return Err("Choose an HTML file".into());
            }
            let mut bytes = Vec::new();
            fs::File::open(&path)
                .map_err(|e| e.to_string())?
                .take(16 * 1024 * 1024 + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            let html = String::from_utf8(bytes).map_err(|_| "HTML must be UTF-8")?;
            source(&html)?;
            let mut c = state.0.lock().unwrap();
            c.base = path.parent().map(|p| p.to_path_buf());
            c.current = Some(path);
            Ok(json!({"html":html.trim_start_matches('\u{feff}'),"context":paths(&c)}))
        }
        "pick_base" | "pick_output" => {
            let dialog = window.dialog().file().set_parent(&window);
            let selected =
                tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_folder())
                    .await
                    .map_err(|e| e.to_string())?
                    .and_then(|v| v.into_path().ok());
            if let Some(path) = selected {
                let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
                let mut c = state.0.lock().unwrap();
                if action == "pick_base" {
                    c.base = Some(path)
                } else {
                    c.output = Some(path)
                }
                return Ok(paths(&c));
            }
            Ok(Value::Null)
        }
        "save" => {
            let html = payload["html"].as_str().ok_or("Missing HTML")?.to_owned();
            source(&html)?;
            let current = state.0.lock().unwrap().current.clone();
            let path = if payload["save_as"] == true || current.is_none() {
                let dialog = window
                    .dialog()
                    .file()
                    .set_parent(&window)
                    .add_filter("HTML", &["html", "htm"])
                    .set_file_name(
                        current
                            .as_ref()
                            .and_then(|p| p.file_name())
                            .and_then(|v| v.to_str())
                            .unwrap_or("document.html"),
                    );
                tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
                    .await
                    .map_err(|e| e.to_string())?
                    .and_then(|v| v.into_path().ok())
            } else {
                current
            };
            let Some(mut path) = path else {
                return Ok(Value::Null);
            };
            if path.extension().is_none() {
                path.set_extension("html");
            }
            if !path
                .extension()
                .and_then(|v| v.to_str())
                .is_some_and(|s| ["html", "htm"].contains(&s.to_ascii_lowercase().as_str()))
            {
                return Err("HTML source must be saved as .html or .htm".into());
            }
            compiler::save_source(&path, &html).map_err(|e| e.message)?;
            let mut c = state.0.lock().unwrap();
            if c.base.is_none() {
                c.base = path.parent().map(|p| p.to_path_buf());
            }
            c.current = Some(path);
            Ok(paths(&c))
        }
        "preview" => {
            let html = payload["html"].as_str().ok_or("Missing HTML")?.to_owned();
            source(&html)?;
            let base = state.0.lock().unwrap().base.clone();
            let service = engine(&app);
            tauri::async_runtime::spawn_blocking(move || {
                service
                    .compiler_preview(&html, base.as_deref())
                    .map_err(|e| e.message)
            })
            .await
            .map_err(|e| e.to_string())?
        }
        "compile" => {
            let html = payload["html"].as_str().ok_or("Missing HTML")?.to_owned();
            source(&html)?;
            let targets: Vec<String> =
                serde_json::from_value(payload["targets"].clone()).map_err(|e| e.to_string())?;
            let page: PageOptions =
                serde_json::from_value(payload.get("page").cloned().unwrap_or(json!({})))
                    .map_err(|e| e.to_string())?;
            let (base, output, current) = {
                let c = state.0.lock().unwrap();
                (c.base.clone(), c.output.clone(), c.current.clone())
            };
            let output = output.ok_or("Choose an output folder")?;
            let stem = current
                .as_ref()
                .and_then(|p| p.file_stem())
                .and_then(|s| s.to_str())
                .unwrap_or("document");
            // A stable source name is provided for generated output names while HTML comes from the editor.
            let output_file = if targets.len() == 1 {
                Some(output.join(format!("{stem}.{}", targets[0])))
            } else {
                None
            };
            let args = CompileOptions {
                path: None,
                html: Some(html),
                targets,
                output: output_file,
                output_dir: if payload["targets"].as_array().is_some_and(|v| v.len() > 1) {
                    Some(output)
                } else {
                    None
                },
                base_dir: base,
                page,
                overwrite: payload["overwrite"] == true,
            };
            let mut service = engine(&app);
            let result = tauri::async_runtime::spawn_blocking(move || {
                service.compile_html(args).map_err(|e| e.message)
            })
            .await
            .map_err(|e| e.to_string())??;
            let mut c = state.0.lock().unwrap();
            if let Some(items) = result["results"].as_array() {
                for item in items {
                    if item["ok"] == true {
                        if let Some(p) = item["path"].as_str() {
                            c.generated.insert(PathBuf::from(p));
                        }
                    }
                }
            }
            Ok(result)
        }
        "copy" => {
            let text = payload["text"]
                .as_str()
                .ok_or("Missing clipboard text")?
                .to_owned();
            tauri::async_runtime::spawn_blocking(move || {
                arboard::Clipboard::new()
                    .and_then(|mut c| c.set_text(text))
                    .map_err(|e| e.to_string())
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok(json!({"copied":true}))
        }
        "automation" => {
            let executable = std::env::current_exe().map_err(|e| e.to_string())?;
            let mut service = engine(&app);
            let doctor = tauri::async_runtime::spawn_blocking(move || {
                service
                    .execute(crate::document_engine::protocol::Request::Doctor {})
                    .map_err(|e| e.message)
            })
            .await
            .map_err(|e| e.to_string())??;
            let tools = crate::mcp::tool_list();
            let config = json!({"mcpServers":{"colite":{"command":executable,"args":["mcp","serve","--stdio"]}}});
            let launcher = std::env::var_os("HOME")
                .map(PathBuf::from)
                .map(|p| p.join(".local/bin/colite"));
            Ok(
                json!({"executable":executable,"cli_installed":launcher.as_ref().is_some_and(|p|p.is_file()),"launcher":launcher,"mcp_config":config,"tools":tools,"doctor":doctor,"stdio_status":"ready_on_client_connection"}),
            )
        }
        "install_cli" => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let executable = std::env::current_exe().map_err(|e| e.to_string())?;
                let home = std::env::var_os("HOME").ok_or("No home directory")?;
                let dir = PathBuf::from(home).join(".local/bin");
                fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                let path = dir.join("colite");
                let command = executable.to_string_lossy().replace('\'', "'\\''");
                fs::write(&path, format!("#!/bin/sh\nexec '{command}' \"$@\"\n"))
                    .map_err(|e| e.to_string())?;
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755))
                    .map_err(|e| e.to_string())?;
                Ok(json!({"path":path,"path_instruction":"export PATH=\"$HOME/.local/bin:$PATH\""}))
            }
            #[cfg(not(unix))]
            {
                Ok(
                    json!({"path":std::env::current_exe().map_err(|e|e.to_string())?,"path_instruction":"Add the application directory to PATH"}),
                )
            }
        }
        "open_result" | "open_folder" => {
            let c = state.0.lock().unwrap();
            let path = if action == "open_folder" {
                c.output.clone().ok_or("No output directory")?
            } else {
                let p = PathBuf::from(payload["path"].as_str().ok_or("Missing result path")?);
                if !c.generated.contains(&p) {
                    return Err("This path is not a workbench result".into());
                }
                p
            };
            drop(c);
            #[cfg(target_os = "macos")]
            let mut command = std::process::Command::new("open");
            #[cfg(target_os = "linux")]
            let mut command = std::process::Command::new("xdg-open");
            #[cfg(windows)]
            let mut command = std::process::Command::new("explorer.exe");
            command.arg(path).spawn().map_err(|e| e.to_string())?;
            Ok(json!({"opened":true}))
        }
        _ => Err("Unknown HTML workbench action".into()),
    }
}
