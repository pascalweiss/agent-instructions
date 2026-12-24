---
kind: rule
core: yes
---

# Not a boolean

YAML would read `yes` as true. This parser does not, on purpose: it accepts `true` and
`false` and says so, rather than guessing at a spelling the format never defined.
