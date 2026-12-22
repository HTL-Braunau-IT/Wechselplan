# Internetsperre API

A teacher blocks a room's internet for a set time. The block is an ACL attached
to the room's routed VLAN interface on an Aruba AOS-CX core switch
(`interface vlan N` → `apply access-list ip <acl> routed-in`); the server
detaches it when the time is up. Every step is written to an audit log.

The ACL is written by hand on the switch and never edited by the app. It should
allow the exempt PCs' object group and the school servers (DHCP, DNS, AD, print
server) and drop everything else, for example:

```
object-group ip address internetsperre-ausnahmen
    10 192.0.2.1

access-list ip internetsperre
    10 permit any internetsperre-ausnahmen any
    20 permit icmp any any
    30 permit any any <server-subnet>/<mask>
    40 deny any any any
```

The object group is optional (setting `exemptGroup`); without it no PC can be
exempt. The app replaces its addresses and never creates it.

Logic lives in `src/lib/internetsperre/`:

| File               | Does                                                                       |
| ------------------ | -------------------------------------------------------------------------- |
| `config.ts`        | `INTERNETSPERRE_ENABLED` gate, duration limits, log retention              |
| `settings.ts`      | switch connection (singleton row, password AES-encrypted)                  |
| `pinned-https.ts`  | HTTPS to the self-signed switch, pinned by SHA-256 certificate fingerprint |
| `switch-client.ts` | AOS-CX REST: login, attach/detach, read state, logout; one call at a time  |
| `blocks.ts`        | start / extend / release, expiry, drift repair, the log                    |
| `baramundi.ts`     | reads PC names and MACs from bConnect (v2, falling back to v1.1)           |
| `pcs.ts`           | PC list, current addresses from ARP, the exempt PCs' object group          |
| `worker.ts`        | 30 s timer started from `src/instrumentation.ts`                           |

## Module switch

Off unless `INTERNETSPERRE_ENABLED=true`. Off means no nav entry, no admin page
link, no worker, and every route below answers **503**.

## Lifecycle

1. `POST` creates an `InternetBlock` as `pending` (a partial unique index allows
   one open block per room → **409** on a second one).
2. The switch session attaches the ACL and reads it back. Success → `active`;
   failure → `failed`, nothing is blocked, **502** with the switch's message.
3. The worker detaches blocks whose `endsAt` has passed (`expire`). A failed
   detach is retried every tick.
4. Every 2 min it re-attaches active blocks the switch lost, e.g. after a reboot
   (`drift_fixed`). Nothing is saved to the startup config, so a reboot opens
   every room until then. ACLs the app did not set are never touched.
5. `DELETE` detaches now. If the switch fails, `endsAt` is set to now and the
   worker keeps retrying (**502** to the caller).

Switch calls are serialised in-process, which assumes a single app instance.

## PCs and exemptions

Every 3 min the worker reads all Windows endpoints from baramundi into
`NetworkPc` and the ARP table from the switch, which maps each MAC to its
current address and room VLAN. A PC belongs to the room it was last seen in,
else to the one its name says (`HTLPC-RE146-TE` → `146`, `HTLPC-EDV2-11` →
`EDV 2`). Reading the whole ARP table takes the switch about 8 s, so it runs
outside the switch queue; a new block uses the addresses of the last read.

`InternetBlock.exemptPcIds` holds the PCs that keep internet. Names containing
`teacherPcSuffix` (default `-TE`, so also `-TE1` and `-TE-S`) are preselected. Exemptions end with the
block. While any room is blocked, the object group is refreshed every 30 s, so a
PC switched on late or given a new address is picked up. An address counts only
inside the blocked room's VLAN, and is dropped once ARP shows it on another
machine. After the last block the worker empties the group (retrying until the
switch confirms), so no old exemption reaches the next block. If only the exemptions fail, the room is still blocked and `lastError`
says so.

## Teacher routes (`staff`)

`{ prefix: '/api/internetsperre', tier: 'staff' }`; each handler calls
`requireAccess('staff')`. Any teacher may block or release any room that has a
VLAN.

### `GET /api/internetsperre`

```json
{
  "configured": true,
  "rooms": [
    {
      "id": 12,
      "name": "146",
      "vlanId": 2146,
      "block": {
        "id": 5,
        "status": "active",
        "startedById": 7,
        "startedByName": "M. Huber",
        "startedAt": "2026-12-18T08:00:00.000Z",
        "endsAt": "2026-12-18T08:50:00.000Z",
        "lastError": null
      }
    }
  ],
  "lessonEnds": ["10:30", "11:25", "12:15"],
  "me": { "teacherId": 7, "isAdmin": false }
}
```

Only rooms with a `vlanId`. `lessonEnds` are the distinct `ScheduleTime.endTime`
values, for "until HH:MM" presets computed in the browser's local time.

### `POST /api/internetsperre/rooms/[roomId]`

Body `{ "until": "<ISO timestamp>", "exemptPcIds": [5] }`. 5 min to 10 h from now.
`exemptPcIds` is optional; left out, the teacher PCs stay online. → `{ ok: true }`;
400 / 404 (no VLAN) / 409 (already blocked) / 502 (switch) / 503 (not set up).

### `PATCH /api/internetsperre/rooms/[roomId]`

Body `{ "minutes": 10 }`. Extends from the later of `endsAt` and now; the result
may not lie more than 10 h ahead.

### `DELETE /api/internetsperre/rooms/[roomId]`

Releases now. When a teacher releases a colleague's block, the log entry's
`detail.startedBy` names the colleague.

### `GET /api/internetsperre/rooms/[roomId]/pcs`

`{ configured, canExempt, syncedAt, syncError, pcs: [{ id, name, ip, online, isTeacher, exempt }] }`.
Without a running block, `exempt` is the default selection.

### `PUT /api/internetsperre/rooms/[roomId]/pcs`

Body `{ "pcIds": [5] }` replaces the exempt PCs of the running block. PCs of
other rooms are ignored. 404 when the room is not blocked, 502 when the switch
refuses (the worker retries).

### `GET /api/internetsperre/log?limit=100`

`{ events: [{ id, at, action, roomName, vlanId, actorName, detail }] }`, newest
first, up to 500. Admins get every event; a teacher only their own. Actions:
`block`, `extend`, `release`, `expire`, `apply_failed`, `release_failed`,
`drift_fixed`, `exempt`. Events older than 400 days are pruned.

## Admin routes (`admin`, under `/api/admin`)

| Route                                           | Does                                                                                                                                                                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET/PUT /api/admin/internetsperre/settings`    | `switchHost`, `apiVersion`, `username`, `password` (write-only), `tlsFingerprint`, `aclName`, `exemptGroup`, `teacherPcSuffix`, `baramundi{Address,Host,Username,Password,Fingerprint}`; no username = API key |
| `POST /api/admin/internetsperre/fingerprint`    | `{ host }` → the switch certificate's SHA-256 fingerprint, CN, expiry                                                                                                                                          |
| `POST /api/admin/internetsperre/test`           | logs in, returns hostname/platform/firmware and whether the ACL exists                                                                                                                                         |
| `POST /api/admin/internetsperre/baramundi-test` | fetches the PC list now → `{ total, withMac, withRoom, teacherPcs }`                                                                                                                                           |
| `GET /api/admin/internetsperre/rooms`           | every room with `vlanId` and `blocked`                                                                                                                                                                         |
| `PUT /api/admin/internetsperre/rooms/[roomId]`  | `{ vlanId: 1–4094 \| null }`; 409 if the VLAN is taken or the room is blocked                                                                                                                                  |
| `GET /api/admin/internetsperre/vlan-status`     | `{ vlans: { "<id>": { exists, acl: none\|ours\|other } } }` read live from the switch                                                                                                                          |

## Switch account

A local AOS-CX user for the app. REST writes need the `administrators` group on
most firmware, so restrict HTTPS on the switch to the app server and the admin
network (control-plane ACL). The certificate fingerprint is confirmed once by
an admin; a switch presenting any other certificate is refused before any
credential is sent.
