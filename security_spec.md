# VozSala Security Specification

## 1. Data Invariants
- All reads and writes require Firebase Authentication (`request.auth != null`).
- No PII (email, phone, address) is stored in Firestore.
- Users can only read/write their own `/users/{userId}` and `/users/{userId}/privateChannels/{channelId}` documents.
- Voice rooms (`/rooms/{roomCode}`) strictly enforce schema keys, size bounds, `maxUsers` between 2 and 16, and `creatorId == request.auth.uid` on creation.
- Room peers (`/rooms/{roomCode}/peers/{peerId}`) can only be created/updated/deleted by `peerId == request.auth.uid`.
- WebRTC signaling (`/rooms/{roomCode}/signals/{signalId}`) requires `fromPeerId == request.auth.uid` on create and allows reads/deletes strictly to `toPeerId == request.auth.uid` (or delete by sender).
- Public text channels (`/textChannels/{channelId}` where `isPrivate == false`) are listable and readable by signed-in users.
- Private text channels (`isPrivate == true`) are excluded from `list` queries and readable only by authorized members in `/textChannels/{channelId}/members/{request.auth.uid}`.
- Joining a private channel's `/members/{userId}` doc requires `userId == request.auth.uid` and either `creatorId == request.auth.uid` or matching `joinCode == parent.code`.
- `/channelCodes/{code}` allows exact `get` lookups only (`allow list: if false`) to prevent code enumeration.
- Messages require `senderId == request.auth.uid` and `timestamp == request.time`, allow delete only by the sender, and allow updates strictly limited to the `reactions` map.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read of `/rooms/ESCUAD`.
2. Shadow field injection on `/users/{uid}` (`{ displayName: "Ana", color: "#5B7CFA", updatedAt: serverTime, isAdmin: true }`).
3. Identity spoofing on `/rooms/ABC123` create (`creatorId: "other-uid"`).
4. Oversized document ID on `/rooms/` (200 chars).
5. Client-forged `timestamp` on message create (`timestamp: new Date(2000, 0, 1)`).
6. Message `senderId` spoofing (`senderId: "victim-uid"`).
7. Non-sender deleting someone else's message in `/textChannels/general/messages/{id}`.
8. Message update mutating `text` instead of `reactions`.
9. Unauthorized `list` on `/channelCodes` to enumerate private chat invite codes.
10. Unauthorized `get` on a private `/textChannels/{privId}/messages/{msgId}` without membership.
11. Creating `/textChannels/{privId}/members/{uid}` with a wrong `joinCode`.
12. Reading another peer's WebRTC signal where `toPeerId != request.auth.uid`.
