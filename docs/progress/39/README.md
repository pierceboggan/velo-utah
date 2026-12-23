# Issue 39 evidence

| View | Before | After |
| --- | --- | --- |
| Desktop (1440 x 900) | [before-desktop.png](before-desktop.png) | [after-desktop.png](after-desktop.png) |
| Mobile (390 x 844) | [before-mobile.png](before-mobile.png) | [after-mobile.png](after-mobile.png) |

The short ride walkthrough is [demo.webm](demo.webm). It shows live HUD values,
the workout overlay, pausing, and the saved ride summary. The capture script
also checks for browser errors and public-origin requests.

Regenerate the after screenshots and video locally with:

```sh
node scripts/capture-issue-39.js
```

The screenshots and recording are captured from the bundled app; no public
assets or network services are used.

## Validation

- `npm test`: 101 passed.
- `npm run test:e2e`: 29 passed; the trainer reconnect test had one transient
  extra flat-resistance packet and passed when rerun by itself.
- Focused WebGL context-loss and trainer reconnect browser tests passed.
- Evidence capture completed with no browser errors or public-origin requests.
