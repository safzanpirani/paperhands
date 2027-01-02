//! `droidhand`: reads and drives an Android phone for agents, through adb.

mod adb;
mod batch;
mod phone;
mod text;

use std::fs::OpenOptions;
use std::io::{ErrorKind, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

const HELP: &str = "\
droidhand: read and drive an Android phone, for agents

Usage:
  droidhand batch [steps...]     run in order and show the final screen (no steps just looks)
      --open APP                 open an app or address
      --tap NAME                 press a control by name
      --wait TEXT                wait up to 10 s for text, even on a quiet screen
      --read TEXT                return matching lines at this step
      --expect TEXT              check the screen and stop on failure
      --snapshot                 show the screen at this step too
      --app APP                  limit listed windows (does not isolate input)
      --never NAME               block presses by label (repeatable)
      --json                     print the complete reply instead of text
  droidhand call --op JSON|-     send one request; prints one JSON reply
      --text                     print what each step did and the screen as plain text instead
      --out-body FILE            write the picture of a capture here
  For batch and call:
      --match TEXT               show matching screen rows in text output (repeat for OR)
      --deadline-ms N            give up after N ms (default 30000)
  droidhand status               the phone, and the droidhand that runs on it
  droidhand connect IP:PORT      connect adb to a phone and remember the address
  droidhand restart              start droidhand on the phone anew
  droidhand remove               stop it and delete its files from the phone
  droidhand version

  --serial S                     which phone, when several are connected (or DROIDHAND_SERIAL)

Example: droidhand batch --open Settings --tap Display --wait Brightness --read Brightness
Use call --op - for sensitive input and advanced steps. --match does not filter reads or errors.

The first call starts droidhand on the phone; nothing is installed there. Requests use the winhand
protocol: windows, observe, act, batch, launch, wait_change, capture. `tree` prints every node.
Places in a listing are on a screen whose longer side is 1280.

Exit codes: 0 ok, 1 the request or one of its steps failed, 2 usage, 5 nothing was sent (no phone)
";

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1).collect::<Vec<_>>().into_iter();
    let command = args.next().unwrap_or_default();
    if matches!(command.as_str(), "" | "help" | "--help" | "-h")
        || args
            .as_slice()
            .iter()
            .any(|s| matches!(s.as_str(), "--help" | "-h"))
    {
        return output(HELP, true);
    }
    let usage = |why: &str| {
        eprintln!("droidhand: {why}\n\n{HELP}");
        ExitCode::from(2)
    };
    let (mut op, mut out, mut deadline, mut address) = (None, None, 30_000_u64, None);
    let is_batch = command == "batch";
    let request = is_batch || command == "call";
    let mut batch = batch::Batch::default();
    let mut words = is_batch;
    let mut matches = Vec::new();
    let mut serial = None;
    while let Some(arg) = args.next() {
        if !arg.starts_with("--") && command == "connect" && address.is_none() {
            address = Some(arg);
            continue;
        }
        match arg.as_str() {
            "--text" if command == "call" => {
                words = true;
                continue;
            }
            "--json" if is_batch => {
                words = false;
                continue;
            }
            "--snapshot" if is_batch => {
                batch.snapshot();
                continue;
            }
            "--" if args.len() == 0 => break,
            "--" if command == "connect" && address.is_none() && args.len() == 1 => {
                address = args.next();
                break;
            }
            _ => {}
        }
        let (flag, value) = match arg.split_once('=') {
            Some((flag, value)) => (flag, value.to_owned()),
            None => match args.next() {
                Some(value) if !value.starts_with("--") => (arg.as_str(), value),
                _ => {
                    return usage(&format!(
                        "{arg} needs a value (use {arg}=VALUE for a leading --)"
                    ));
                }
            },
        };
        match flag {
            "--op" if command == "call" => op = Some(value),
            "--out-body" if command == "call" => out = Some(PathBuf::from(value)),
            "--deadline-ms" if request => match value.parse() {
                Ok(ms) => deadline = ms,
                Err(_) => return usage("--deadline-ms takes a number"),
            },
            "--match" if request && value.trim().is_empty() => return usage("--match needs text"),
            "--match" if request => matches.push(value.to_lowercase()),
            "--serial" if serial.is_some() || value.trim().is_empty() => {
                return usage("give one nonempty --serial");
            }
            "--serial" => serial = Some(value),
            _ if is_batch => {
                if let Err(e) = batch.add(flag, &value) {
                    return usage(&e);
                }
            }
            _ => return usage(&format!("unknown option {flag}")),
        }
    }
    if !words && !matches.is_empty() {
        return usage("--match needs text output (use batch without --json, or call --text)");
    }
    let serial = serial.or_else(|| {
        std::env::var("DROIDHAND_SERIAL")
            .ok()
            .filter(|s| !s.is_empty())
    });
    let serial = serial.as_deref();
    let done = match command.as_str() {
        "version" | "--version" => {
            return output(concat!("droidhand ", env!("CARGO_PKG_VERSION"), "\n"), true);
        }
        "call" | "batch" => {
            if is_batch {
                op = Some(batch.request());
            }
            let Some(mut op) = op else {
                return usage("call needs --op");
            };
            if op == "-" {
                op.clear();
                if let Err(e) = std::io::stdin().read_to_string(&mut op) {
                    return usage(&format!("could not read the request: {e}"));
                }
            }
            return call(
                serial,
                op.trim(),
                out,
                Duration::from_millis(deadline.clamp(1, 600_000)),
                words,
                &matches,
            );
        }
        "status" => phone::find(serial).and_then(|serial| {
            println!("phone: {serial}");
            let mut stream = phone::hand(&serial)?;
            phone::send(&mut stream, "{\"method\":\"ping\"}", Duration::from_secs(5))?;
            let reply = phone::receive(&mut stream)?.0;
            let words = text::Json::parse(&reply).map(|r| r.get("result").clone());
            let words = words.unwrap_or(text::Json::Null);
            println!(
                "droidhand {}: {}",
                words.text("version"),
                words.text("says")
            );
            Ok(())
        }),
        "connect" => match address {
            Some(address) => phone::connect(&address),
            None => return usage("connect needs IP:PORT"),
        },
        "restart" => phone::find(serial).and_then(|serial| phone::restart(&serial)),
        "remove" => phone::find(serial).and_then(|serial| phone::remove(&serial)),
        other => return usage(&format!("unknown command {other}")),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("droidhand: {e}");
            ExitCode::FAILURE
        }
    }
}

fn output(s: &str, ok: bool) -> ExitCode {
    let mut out = std::io::stdout().lock();
    if let Err(e) = out.write_all(s.as_bytes()).and_then(|()| out.flush())
        && e.kind() != ErrorKind::BrokenPipe
    {
        eprintln!("droidhand: could not write reply: {e}");
        return ExitCode::FAILURE;
    }
    if ok {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

/// Whether a request only looks, so that it may be sent again when its answer was lost.
fn only_looks(op: &str) -> bool {
    // Only a request that is known as a whole. JSON escapes and keys given twice could hide an action.
    let looks = [
        r#"{"method":"ping"}"#,
        r#"{"method":"windows"}"#,
        r#"{"method":"tree"}"#,
        r#"{"method":"observe"}"#,
        r#"{"method":"capture"}"#,
        r#"{"method":"batch","steps":[],"observe":true,"capture":false}"#,
    ];
    looks.contains(&op)
}

#[test]
fn lost_replies_do_not_replay_actions() {
    assert!(only_looks(r#"{"method":"observe"}"#));
    assert!(!only_looks(r#"{"method":"\u0061ct"}"#));
    assert!(!only_looks(r#"{"method":"observe","method":"shutdown"}"#));
    assert!(!only_looks(
        r#"{"method":"batch","steps":[{"step":"expect"}]}"#
    ));
    assert!(only_looks(
        r#"{"method":"batch","steps":[],"observe":true,"capture":false}"#
    ));
    assert!(!only_looks(
        r#"{"method":"batch","steps":[],"steps":[{"step":"act"}]}"#
    ));
    assert!(!only_looks(
        r#"{"method":"batch","steps":[],"st\u0065ps":[{"step":"act"}]}"#
    ));
    assert!(!only_looks(
        r#"{"method":"batch","steps":[],'steps':[{'step':'act'}]}"#
    ));
}

fn call(
    serial: Option<&str>,
    op: &str,
    out: Option<PathBuf>,
    deadline: Duration,
    words: bool,
    matches: &[String],
) -> ExitCode {
    let serial = match phone::find(serial) {
        Ok(serial) => serial,
        Err(e) => {
            eprintln!("droidhand: {e}. Nothing was sent");
            return ExitCode::from(5);
        }
    };
    let ask = || -> std::io::Result<_> {
        let mut stream = phone::reach(&serial)?;
        Ok(phone::send(&mut stream, op, deadline).and_then(|()| phone::receive(&mut stream)))
    };
    let answer = match ask() {
        Ok(Err(_)) if only_looks(op) => ask(),
        other => other,
    };
    match answer {
        Err(e) => {
            eprintln!("droidhand: {e}. Nothing was sent");
            ExitCode::from(5)
        }
        Ok(Ok((reply, body))) => {
            if let Some(out) = out.filter(|_| !body.is_empty()) {
                let written = OpenOptions::new()
                    .write(true)
                    .truncate(true)
                    .create(true)
                    .mode(0o600)
                    .open(&out)
                    .and_then(|mut f| f.write_all(&body));
                if let Err(e) = written {
                    eprintln!("droidhand: could not write {}: {e}", out.display());
                    return ExitCode::FAILURE;
                }
            }
            let parsed = text::Json::parse(&reply);
            let ok = parsed
                .as_ref()
                .is_some_and(|r| r.get("id") == &text::Json::Number(1.0) && r.is("ok"));
            if !words {
                output(&format!("{reply}\n"), ok)
            } else if let Some(parsed) = parsed {
                output(&text::show(&parsed, matches), ok)
            } else {
                eprintln!("droidhand: unreadable reply. Look before you repeat the request.");
                ExitCode::FAILURE
            }
        }
        Ok(Err(e)) => {
            let why = if e.kind() == ErrorKind::UnexpectedEof {
                "the connection to the phone broke".into()
            } else {
                e.to_string()
            };
            eprintln!("droidhand: outcome unknown: {why}; look before you repeat it");
            ExitCode::FAILURE
        }
    }
}
