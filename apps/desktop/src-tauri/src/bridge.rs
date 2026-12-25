use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use tauri::{AppHandle, Emitter, Manager};

const BRIDGE_ADDR: &str = "127.0.0.1:47821";
const MAX_BODY_BYTES: usize = 40 * 1024 * 1024;

fn write_http_response(stream: &mut TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: application/json\r\n\
         Content-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type, Authorization\r\n\
         Connection: close\r\n\r\n\
         {body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn handle_client(mut stream: TcpStream, app: &AppHandle) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let path = parts[1];

    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() || line.trim().is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().unwrap_or(0);
            }
        }
    }

    if method == "OPTIONS" {
        write_http_response(&mut stream, "204 No Content", "");
        return;
    }

    if method == "GET" && path == "/api/health" {
        write_http_response(
            &mut stream,
            "200 OK",
            r#"{"ok":true,"app":"Marginalia","mode":"tauri-bridge"}"#,
        );
        return;
    }

    if method == "POST"
        && (path == "/api/clip/html"
            || path == "/api/clip/pdf"
            || path == "/api/clip/blocks"
            || path == "/api/clip/status")
    {
        if content_length == 0 || content_length > MAX_BODY_BYTES {
            write_http_response(&mut stream, "400 Bad Request", r#"{"ok":false,"error":"Invalid body length"}"#);
            return;
        }

        let mut body = vec![0u8; content_length];
        if reader.read_exact(&mut body).is_err() {
            write_http_response(&mut stream, "400 Bad Request", r#"{"ok":false,"error":"Failed reading body"}"#);
            return;
        }

        let Ok(body_str) = String::from_utf8(body) else {
            write_http_response(&mut stream, "400 Bad Request", r#"{"ok":false,"error":"Invalid UTF-8"}"#);
            return;
        };

        let event_name = if path == "/api/clip/pdf" {
            "marginalia://clip-pdf"
        } else if path == "/api/clip/blocks" {
            "marginalia://clip-blocks"
        } else if path == "/api/clip/status" {
            "marginalia://clip-status"
        } else {
            "marginalia://clip-html"
        };

        let _ = app.emit(event_name, body_str);
        if path != "/api/clip/status" {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }

        write_http_response(&mut stream, "200 OK", r#"{"ok":true,"deliveredToClients":1}"#);
        return;
    }

    write_http_response(&mut stream, "404 Not Found", r#"{"ok":false,"error":"Not found"}"#);
}

pub fn spawn_clip_bridge(app: AppHandle) {
    thread::spawn(move || {
        let Ok(listener) = TcpListener::bind(BRIDGE_ADDR) else {
            return;
        };
        for stream in listener.incoming().flatten() {
            handle_client(stream, &app);
        }
    });
}
