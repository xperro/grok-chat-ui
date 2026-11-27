# Grok Chat UI

Source for the Grok Chat extension's sidebar and editor panel, plus the Grok Bot setup screen. The browser preview serves the webview markup, JavaScript, styles, translations, and artwork with a small demo harness.

## Run the preview

From the repository root, start a local static server with Python 3.

```sh
python -m http.server 8000 --bind 127.0.0.1
```

- [Chat sidebar](http://127.0.0.1:8000/)
- [Chat editor layout](http://127.0.0.1:8000/?view=editor)
- [Grok Bot setup](http://127.0.0.1:8000/bot.html)
- [Chat preview in Spanish](http://127.0.0.1:8000/?lang=es)

The preview uses a fixed chat response and sample workspace data. Provider sign-in, microphone capture, workspace operations, and external connections require the VS Code extension host. The Grok Bot address in the preview is a reserved example domain.

The frontend is under the [PolyForm Noncommercial License 1.0.0](LICENSE).
