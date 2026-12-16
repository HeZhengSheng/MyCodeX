pub fn link_error(target: &str) -> Option<&'static str> {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return Some("open target is empty");
    }
    if trimmed.contains('\0') {
        return Some("open target contains null byte");
    }
    let lower = trimmed.to_ascii_lowercase();
    if let Some(colon) = lower.find(':') {
        let scheme = &lower[..colon];
        // Allow Windows drive letters like C:\...
        let is_drive = scheme.len() == 1 && scheme.as_bytes()[0].is_ascii_alphabetic();
        if !is_drive && !matches!(scheme, "https" | "http" | "mailto") {
            return Some("only apps, folders, http(s) URLs, and mailto links can be opened");
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_apps_folders_urls_and_rejects_dangerous_schemes() {
        assert!(link_error("Notepad").is_none());
        assert!(link_error(r"C:\Users\hank\Downloads").is_none());
        assert!(link_error("https://example.com").is_none());
        assert!(link_error("mailto:test@example.com").is_none());
        assert!(link_error("javascript:alert(1)").is_some());
        assert!(link_error("file:///etc/passwd").is_some());
    }
}
