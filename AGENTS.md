# Security architecture

- Shared CSV exports encode every cell through the formula-neutralizing helper so user data cannot become spreadsheet commands.
- Document views fetch storage bytes with the current session instead of issuing bearer links so subsequent requests recheck access.
- Edge request validation lives in dependency-free shared helpers so malicious message roles and cross-tenant file paths can be tested without calling external services.
- Minute approval transitions are enforced by a database trigger, not interface visibility, so direct requests cannot bypass approval.
- Assistant and minute-generation gateway calls use the server SDK with generated contracts so payload roles and streamed responses remain typed.