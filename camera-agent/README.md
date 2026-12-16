# PALOT camera agent

Runs on the playa's PC. It reads plates from the Hikvision camera on the local
network and sends them, with their photo, to PALOT on the internet. PALOT never
has to reach the camera.

Needs Node 20 or newer. No packages to install.

## Install (Windows 10)

1. Copy this folder to the PC, for example to `C:\palot-camera-agent`. Keep
   nothing else in it.
2. Copy `config.example.json` to `config.json` and fill it in. The camera token
   is the one of this playa in PALOT.
3. Turn on automatic time in Windows. Entry times follow the PC clock.
4. If the camera already pushes events to PALOT, turn that off.
5. In PowerShell opened with **Run as administrator**:

   ```powershell
   cd C:\palot-camera-agent
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

The agent now starts with the PC, without anyone logging in. Run `install.ps1`
again after updating the files. `uninstall.ps1` removes it.

## Day to day

| To | Do (elevated PowerShell, in the folder) |
| --- | --- |
| See what it is doing | `Get-Content data\agent.log -Encoding UTF8 -Tail 30 -Wait` |
| Test camera, address and token | `runtime\node.exe agent.js --check` |
| Apply a change in `config.json` | `Stop-ScheduledTask 'PALOT Camera Agent'; Start-ScheduledTask 'PALOT Camera Agent'` |

Do not start `agent.js` by hand while the task is running.

## Settings

| Name | Meaning | Default |
| --- | --- | --- |
| `cameraUrl`, `cameraUser`, `cameraPassword` | Camera on the local network | required |
| `palotUrl` | PALOT backend; use `https://` | required |
| `cameraToken` | Token of this playa | required |
| `pollIntervalMs` | Time between questions to the camera | 2000 |
| `settleMs` | How long a read is held to merge it with others of the same car | 3000 |
| `duplicateWindowMs` | A plate is not sent again within this time | 120000 |
| `clockCheckMs` | Time between measurements of the camera clock | 60000 |

## What it does with a read

- The first run starts from now. Later runs continue where the last one ended.
- The camera clock is compared with the PC clock and the capture time corrected.
- Of several reads of one car, the fullest is sent. A short read on its own is
  sent as it is; the cashier can correct the plate.
- A read without any digit is discarded: it is not a plate.
- A car read again up to 15 minutes after its exit was registered is taken to be
  driving out and opens no new stay. A car that really comes back that soon must
  be entered by hand. The minutes are set on the PALOT server with
  `CAMERA_EXIT_IGNORE_MINUTES` (0 turns this off).
- Without PALOT or internet, reads wait in `data\state.json` and are sent in
  order later, with their real entry time. A wrong token or address also waits.
- A read that PALOT refuses, for example because the playa is closed, is logged
  and discarded.
- The photo goes after the vehicle is registered. Without it the vehicle stays.

The camera lists only its latest reads (20 were seen), so cars are lost if the
agent itself is off while more than that go by.

`data\agent.log` is renamed to `agent.log.1` at 2 MB; only those two are kept.

## Tests

`node --test` in this folder.
