//! Turn ordered shell arguments into one ordinary batch. Only the phone acts.

use std::fmt::Write;

#[derive(Default)]
pub struct Batch {
    steps: Vec<String>,
    never: Vec<String>,
    app: Option<String>,
}

impl Batch {
    pub fn snapshot(&mut self) {
        self.steps.push(r#"{"step":"observe"}"#.into());
    }

    pub fn add(&mut self, flag: &str, value: &str) -> Result<(), String> {
        if value.trim().is_empty() {
            return Err(format!("{flag} needs a nonempty value"));
        }
        let s = quote(value);
        match flag {
            "--app" if self.app.is_some() => return Err("use --app only once".into()),
            "--app" => self.app = Some(s),
            "--never" => self.never.push(s),
            "--open" => self.steps.push(format!(r#"{{"step":"launch","path":{s}}}"#)),
            "--tap" => self.steps.push(format!(
                r#"{{"step":"act","target":{{"by":"locator","name":{s}}},"kind":{{"action":"invoke"}}}}"#
            )),
            "--wait" => self.steps.push(format!(
                r#"{{"step":"wait","condition":{{"kind":"text_present","text":{s}}},"full":true}}"#
            )),
            "--read" | "--expect" => {
                let step = &flag[2..];
                self.steps.push(format!(r#"{{"step":"{step}","text":{s}}}"#));
            }
            _ => return Err(format!("unknown batch option {flag}")),
        }
        Ok(())
    }

    pub fn request(self) -> String {
        let mut op = format!(
            r#"{{"method":"batch","steps":[{}],"observe":true,"capture":false"#,
            self.steps.join(",")
        );
        if let Some(app) = self.app {
            let _ = write!(op, r#","app":{app}"#);
        }
        if !self.never.is_empty() {
            let _ = write!(op, r#","never":[{}]"#, self.never.join(","));
        }
        op.push('}');
        op
    }
}

fn quote(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\0'..='\u{1f}' => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

#[test]
fn one_request_keeps_order_and_quotes_labels() {
    use crate::text::Json;
    let mut batch = Batch::default();
    assert!(crate::only_looks(&Batch::default().request()));
    let label = "A\\B \"☃\"\n\t\u{1b}\"},{\"step\":\"act";
    batch.add("--app", "Clock").unwrap();
    batch.add("--open", "Clock").unwrap();
    batch.add("--never", "Delete").unwrap();
    batch.add("--tap", label).unwrap();
    batch.snapshot();
    batch.add("--wait", "Alarm").unwrap();
    batch.add("--never", "Save").unwrap();
    batch.add("--read", "Monday").unwrap();
    batch.add("--expect", "Tuesday").unwrap();
    assert!(batch.add("--app", "Other").is_err());
    assert!(batch.add("--tap", "  ").is_err());
    assert!(batch.add("--unknown", "x").is_err());
    let op = batch.request();
    assert!(!crate::only_looks(&op));
    let parsed = Json::parse(&op).unwrap();
    assert_eq!(parsed.get("observe"), &Json::Bool(true));
    assert_eq!(parsed.text("app"), "Clock");
    assert_eq!(
        parsed.get("never"),
        &Json::parse(r#"["Delete","Save"]"#).unwrap()
    );
    let Json::List(steps) = parsed.get("steps") else {
        panic!()
    };
    assert_eq!(
        steps.iter().map(|s| s.text("step")).collect::<Vec<_>>(),
        ["launch", "act", "observe", "wait", "read", "expect"]
    );
    assert_eq!(steps[1].get("target").text("name"), label);
    assert_eq!(steps[3].get("full"), &Json::Bool(true));
    assert_eq!(steps[3].get("condition").text("kind"), "text_present");
}
