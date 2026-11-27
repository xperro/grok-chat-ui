# Grok Chat UI

The public frontend for the Grok Chat VS Code extension. Explore the chat sidebar, the full-width editor panel, and the Grok Bot setup screen in a browser. The preview runs locally with sample data and requires only Python 3.

## Run the preview

Clone the repository and start the static server from its root.

```sh
git clone https://github.com/xperro/grok-chat-ui.git
cd grok-chat-ui
python -m http.server 8000 --bind 127.0.0.1
```

| View | Open in your browser |
| --- | --- |
| Chat sidebar | [localhost:8000](http://127.0.0.1:8000/) |
| Chat editor | [localhost:8000/?view=editor](http://127.0.0.1:8000/?view=editor) |
| Grok Bot setup | [localhost:8000/bot.html](http://127.0.0.1:8000/bot.html) |
| Chat in Spanish | [localhost:8000/?lang=es](http://127.0.0.1:8000/?lang=es) |

Send a prompt to see the sample reply. In Grok Bot, try changing the sample file selection and click **Prepare connection** to see the simulated connection card. Provider sign-in, microphone capture, workspace operations, and real connections require the VS Code extension host.

## Screenshots

### Chat in the editor

The editor layout shows a sample conversation above the chat composer.

![Grok Chat editor with a sample prompt, a rendered reply, and the chat composer](docs/screenshots/chat-editor.png)

### Chat sidebar

The sidebar keeps the composer, model controls, and prompt shortcuts in a compact panel.

<img src="docs/screenshots/chat-sidebar.png" alt="Grok Chat sidebar showing prompt shortcuts, model controls, and the message composer" width="440">

### Grok Bot setup

The setup screen shows which sample files are shared, what tasks Bot can request, and the available connection options.

<img src="docs/screenshots/grok-bot-setup.png" alt="Grok Bot setup with sample files, task permissions, and connection options" width="760">

## Source layout

| Path | Contents |
| --- | --- |
| [index.html](index.html) | Chat markup shared by the sidebar and editor |
| [bot.html](bot.html) | Grok Bot setup markup |
| [media/](media/) | Webview scripts, styles, and artwork |
| [preview/](preview/) | Browser demo handlers and chat translations |
| [docs/screenshots/](docs/screenshots/) | Captures from the browser preview |

## License

[PolyForm Noncommercial License 1.0.0](LICENSE)
