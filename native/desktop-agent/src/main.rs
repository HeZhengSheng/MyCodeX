use t3_desktop_agent::{AgentBackend, FakeBackend, run_stdio};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let fake = args.iter().any(|a| a == "--fake");

    let backend: Box<dyn AgentBackend> = if fake {
        Box::new(FakeBackend::default())
    } else {
        #[cfg(windows)]
        {
            match t3_desktop_agent::WindowsBackend::new() {
                Ok(b) => Box::new(b),
                Err(e) => {
                    eprintln!("t3-desktop-agent: {e}");
                    std::process::exit(1);
                }
            }
        }
        #[cfg(not(windows))]
        {
            eprintln!(
                "t3-desktop-agent: Windows backend runs on Windows only; pass --fake for offline mode"
            );
            std::process::exit(1);
        }
    };

    std::process::exit(run_stdio(backend, fake));
}
