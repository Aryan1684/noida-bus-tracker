## Interface design

- Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
- Never invent testimonials, logos, user counts or stats.

Read DESIGN.md before editing a screen. Update it when the design changes and run `designmd lint DESIGN.md` with Google's DESIGN.md CLI. Build or serve the affected pages locally. Run `design-slop-cop <preview-url> --json` on each changed web page using the reviewed CLI. Use a local or authorized preview with no credentials in the URL. The tool writes screenshots locally.

Check that the page actually rendered before trusting the score. Inspect flagged elements at desktop and phone widths, fix genuine issues within scope, then rerun. Record any intentional exceptions and any checks you couldn't run. Test keyboard access, visible focus, reduced motion and text zoom separately. Keep audit-only work read-only.
