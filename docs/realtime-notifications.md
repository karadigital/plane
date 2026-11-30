# Realtime notifications

## Realtime notifications do not show up

A mention or a new assignment should show a popup while you work. If nothing appears:

1. **Open `http://localhost:3000`, not `http://127.0.0.1:3000`.** They look the same but
   the browser treats them as two different sites. Your login cookie is sent to
   `localhost` only, so the notification stream gets a 401 and stays quiet.
2. **The `live` app must be running.** Start it with
   `pnpm turbo run dev --filter=live`.
3. **Check `CORS_ALLOWED_ORIGINS` in `apps/live/.env`.** It must list the address of the
   web app (`http://localhost:3000`). `./setup.sh` already puts it there.
4. **Check the live server is connected to Redis:**

   ```bash
   curl http://localhost:3100/live/health
   ```

   You want `"redis":"connected"` and `"notifications":"enabled"`. `"disabled"` means the
   push is off — the notification tray still works, only the popup is missing.
