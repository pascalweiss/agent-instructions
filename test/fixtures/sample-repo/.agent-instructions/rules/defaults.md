---
---

# Defaults

Frontmatter that sets nothing at all. It exists so the loader's defaults are proven
against a real file rather than only against a constructed string: `kind` becomes
`rule` and `core` becomes `false` (ADR-001, ADR-005), and `tags` is empty.
