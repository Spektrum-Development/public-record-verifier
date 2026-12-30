# Consultation platform public record: specification

Specification version `1.0.0-draft`. Draft until the freeze in week 6 of the launch plan; from
then on any change to this document is a new specification version, and every entry and
checkpoint carries the version it was written under.

This document is complete on its own. An implementer who has only this text must be able to
reproduce every hash the record publishes for an item or a private entry, given the same inputs,
and to verify every entry and link. The payloads of operator entries (section 5.2) are the one
exception: a verifier checks them for shape, not meaning, and their inputs are governance
procedures outside this document. Where a choice was made
between equivalent options, the choice is stated and the reason follows in italics.

## 1. Versioning

- `SPEC_VERSION` is a semantic version string. Every entry carries it as `spec`; every checkpoint
  will carry it too (section 10).
- A verifier implements a list of versions and accepts an entry written under any of them; an
  entry under any other version is a failure of kind `spec`, never a pass. Entries written before
  the freeze under a draft version stay in the chain, so a verifier for `1.0.0` will list the
  final draft version among those it implements.
- _A verifier that skipped entries it did not understand would prove nothing about them._

## 2. Definitions

- **Item**: one thing a product holds that the record observes: a Decidim proposal, comment or
  meeting; a MediaWiki revision or a version of a library file; a DSpace item or bitstream
  (observed while the library was held in DSpace); a Chatwoot message; an ODK Central submission.
- **Identity**: what names an item across observations (section 5.3).
- **Entry**: one line of the chain (section 5).
- **Chain**: the entries in sequence order, each sealing the one before (section 5.4).
- **Commitment**: a keyed hash that proves a value was present without revealing it (section 6.3).
- **Salt**: the 32-byte key of every commitment for one item, held only by the record (section 6.4).
- **Digest**: SHA-256 (FIPS 180-4), written as 64 lowercase hexadecimal characters.

## 3. Canonical form

The canonical form of a value is the JSON Canonicalization Scheme, RFC 8785, with these
restrictions:

1. Object keys are sorted by UTF-16 code units, ascending, at every level.
2. Strings are serialised as received. No Unicode normalisation is applied; a composed and a
   decomposed form of the same text are different strings.
3. String escaping is exactly that of ECMAScript `JSON.stringify`: `"`, `\`, and the control
   characters U+0000 to U+001F are escaped (`\"`, `\\`, `\n`, `\r`, `\t`, `\b`, `\f`, or `\u00XX`);
   everything else, including non-ASCII characters and surrogate pairs, is written as is; a lone
   surrogate is escaped as `\udXXX` with lowercase hex digits, as `JSON.stringify` writes it.
4. Numbers are serialised as ECMAScript `Number::toString` prints them (so `1e21` is `1e+21`,
   `-0` is `0`). Only finite numbers are representable. Within the record, every number is an
   integer (section 4.2).
5. `true`, `false` and `null` are the literals.
6. A property whose value is `undefined` is omitted. `undefined` as an array member is refused.
7. Only plain objects and arrays are representable. Dates, maps, sets, typed arrays, bigints and
   functions are refused; they must be converted to strings or integers first (section 4).

_Refusal rather than coercion: two implementations that both refuse the same inputs cannot
disagree on them._

The ordering example of RFC 8785 section 3.2.3 applies unchanged.

## 4. Formats

Values that reach the canonical form are first brought to fixed formats, so that a product
upgrade which changes only how a value is written does not change a hash.

### 4.1 Timestamps

A timestamp is a string `YYYY-MM-DDTHH:mm:ss.sssZ`: UTC, millisecond precision, `Z` suffix.
An input is accepted in one of two forms and normalised to it:

- A zoned ISO 8601 date-time matching
  `YYYY-MM-DDTHH:mm[:ss[.f+]](Z|±HH[[:]mm])` (the `T` and `Z` in either case). Precision finer
  than a millisecond is truncated (`2026-09-23T01:09:30.104964Z` becomes
  `2026-09-23T01:09:30.104Z`). A date-time that does not exist (`2026-02-30`, hour `24`,
  second `60`) is refused, never rolled over. A date-time without an explicit zone, or a date
  alone, is refused: its meaning would depend on the machine.
- An integer, read as Unix seconds (how Chatwoot gives its times): `1727000000` becomes
  `2024-09-22T10:13:20.000Z`.

A **checkpoint day** is the timestamp of UTC midnight of the day a time falls in:
`2026-12-01T00:00:00.000Z` for any time on 1 December 2026 UTC.

### 4.2 Integers

Every number in an entry or the plain part of a committed item is a safe integer (absolute
value below 2^53). A plain integer field given as a decimal string (`"7"`) is converted; anything
else in a plain field is refused. In a committed value (section 6.3), at any depth, a number that
is not a safe integer is replaced by its ECMAScript string form before the commitment is computed
(`151.21` becomes `"151.21"`), so a coordinate or a score is committed as text and no such number
ever reaches the canonical form.

### 4.3 Digests and identifiers

Digests are 64 lowercase hexadecimal characters. Product identifiers are strings as the product
gives them, including numeric identifiers (`"661"`).

## 5. Entries

### 5.1 Fields

An entry body is a plain object with exactly these properties, and a verifier refuses an entry
with any other property, since nothing outside the body is covered by the hash:

| Property     | Type                             | Meaning                                                                                                                                                        |
| ------------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spec`       | string                           | The specification version the entry was written under.                                                                                                         |
| `sequence`   | integer ≥ 1                      | 1 for the genesis entry, then the previous entry's sequence plus one, with no gap ever.                                                                        |
| `previous`   | digest                           | The `hash` of the entry before; sixty-four `0` characters for the genesis entry.                                                                               |
| `event`      | string, one of section 5.2       | What happened.                                                                                                                                                 |
| `identity`   | object of section 5.3, or `null` | The item the entry speaks about; `null` for private and operator entries.                                                                                      |
| `revision`   | string or `null`                 | The product's version marker for the observed state (a revision id, a version number, an instance id, a last-modified time); `null` when `identity` is `null`. |
| `payload`    | digest                           | The digest of the canonical committed item (section 6), or a private entry's commitment (7).                                                                   |
| `sourceTime` | timestamp or `null`              | The product's own time for the change; `null` when it has none, and always for private entries.                                                                |
| `recordTime` | timestamp                        | When the record appended the entry; the checkpoint day for private entries.                                                                                    |

The entry as published adds one property, `hash` (section 5.4).

### 5.2 Event types

Item events, which carry an identity and a revision:

- `item`: the item was observed for the first time.
- `superseded`: the item's payload changed.
- `tombstone`: the item disappeared from its product and a direct fetch confirmed the absence.
- `reinstated`: a tombstoned item returned. Its payload is the returned content; a return with
  the same content as before is still a `reinstated` entry, never a second `item` entry.
- `redaction`: the item's salt was destroyed (section 8). The payload is the digest of the
  canonical object `{"saltFingerprint": <fingerprint>}` where the fingerprint is the digest of
  the salt bytes.
- `divergence`: the record saw what section 8 defines as divergence.

Private entries: `private`, with no identity and no source time (section 7).

Operator entries, which carry no identity and no revision: `gate`, `publishing-approval`,
`source-unavailable`, `source-change-declared`, `record-restored`, `key-rotation`, `launch`,
`erasure-approved`, `de-anonymisation`.
Their payloads are digests of canonical objects defined by the record's operator procedures,
which this document does not specify; a verifier checks such an entry's shape and links, not the
meaning of its payload.

### 5.3 Identity

```
{ "source": string, "id": string, "creationMarker": string }
```

- `source` names the product and item type, for example `decidim.proposal`, `mediawiki.revision`,
  `mediawiki.file`, `dspace.item`, `chatwoot.message`, `odk.submission`.
- `id` is the product's own identifier for the item.
- `creationMarker` is a value fixed when the item was created (its creation timestamp, or the
  uuid of the item a file was attached to). An `id` seen again with another creation marker
  is another item, and section 8 treats the reuse as divergence.
  All three are non-empty strings. The identity is the same in every entry about an item; what
  changed between two observations is the entry's `revision`, which is not part of the identity.

### 5.4 Hash and chain

`hash` is the digest of the canonical form of the entry body (every property of section 5.1,
`hash` excluded). Because the body includes `previous`, each entry seals the entry before it, and
the chain from the genesis entry to any entry is fixed by that entry's hash.

The genesis entry has `sequence` 1 and `previous` of sixty-four `0` characters.

## 6. Committed items

### 6.1 Structure

The record does not publish an item. It publishes the digest of the item's **committed form**,
a plain object:

```
{
  "type": string,                 the item type, as in identity.source
  "plain": { ... },               the allowlisted structural fields, normalised (section 6.2)
  "committed": { ... } | null     one commitment per remaining field (section 6.3), or null after erasure
}
```

`payload` in the entry is the digest of the canonical form of this object.

The committed form is built from the item as follows. For each property of the item, in any
order: a property whose value is `undefined` is skipped; a property named in the item type's
allowlist (section 6.2) goes into `plain` under its own name, normalised as the allowlist says
(a `null` value stays `null`); every other property goes into `committed` under its own name as
its commitment (section 6.3). When the item's salt has been destroyed, `committed` is `null` and
no commitment is computed.

### 6.2 The plain-field allowlist

Plain fields are named per item type. Every field of the item that is not on the allowlist is
committed. A field marked `(timestamp)` is normalised as in section 4.1, `(integer)` as in
section 4.2, `(digests)` is an object of names to digests; an unmarked plain field is a string,
a boolean or `null` as the product gives it, and anything else in it is refused.

| Item type            | Plain fields                                                                                                                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decidim.proposal`   | `componentId`, `publishedAt` (timestamp), `answeredAt` (timestamp), `withdrawnAt` (timestamp), `versionsCount` (integer), `state`, `withdrawn`, `fingerprint`                                                                     |
| `decidim.comment`    | `commentableType`, `commentableId`, `parentId`, `depth` (integer), `createdAt` (timestamp), `alignment` (integer)                                                                                                                 |
| `decidim.meeting`    | `componentId`, `reference`, `publishedAt` (timestamp), `startTime` (timestamp), `endTime` (timestamp), `closedAt` (timestamp), `withdrawnAt` (timestamp), `closed`, `withdrawn`, `privateMeeting`, `transparent`, `typeOfMeeting` |
| `mediawiki.revision` | `pageId` (integer), `revid` (integer), `parentId` (integer), `timestamp` (timestamp), `sha1`, `length` (integer)                                                                                                                  |
| `mediawiki.file`     | `pageId` (integer), `timestamp` (timestamp), `sha1`, `size` (integer), `mime`, `revid` (integer)                                                                                                                                  |
| `dspace.item`        | `uuid`, `handle`, `lastModified` (timestamp), `accessioned` (timestamp), `inArchive`, `withdrawn`, `discoverable`, `versionNumber` (integer)                                                                                      |
| `dspace.bitstream`   | `uuid`, `itemUuid`, `bundleName`, `sequenceId` (integer), `sizeBytes` (integer), `md5`, `sha256`                                                                                                                                  |
| `chatwoot.message`   | `conversationId` (integer), `inboxId` (integer), `messageType`, `createdAt` (timestamp), `private`                                                                                                                                |
| `odk.submission`     | `projectId` (integer), `formId`, `formVersion`, `submittedAt` (timestamp), `updatedAt` (timestamp), `edits` (integer), `reviewState`, `attachmentsExpected` (integer), `attachmentsPresent` (integer), `attachments` (digests)    |

A Decidim item's `updatedAt` is the entry's source time, and its revision where the product
keeps no version count (meetings and comments); it is never a committed field. A count that
other entries account for (a proposal's or meeting's comments) or that moves on its own (a
meeting's attendees) is not committed either. A reviewer builds each item from the fields
above alone.

#### What each item consists of

Everything the record commits for an item is listed here; a field not named is not part of the
item. The plain fields are those of the table; every other field is committed.

- `decidim.proposal`: `componentId`, `publishedAt`, `versionsCount`, `state`, `answeredAt`,
  `withdrawn`, `withdrawnAt`, `fingerprint` (plain); `title`, `body`, `answer` (committed). The
  revision is `versionsCount`; the source time is `updatedAt`. A proposal its author withdraws
  stays listed and served with `withdrawn` set, and the withdrawal is a version, so it is recorded
  as a supersession, never a tombstone.
- `decidim.comment`: `commentableType`, `commentableId`, `parentId`, `depth`, `createdAt`,
  `alignment` (plain); `body`, `author` (committed). The revision and the source time are both
  `updatedAt`.
- `decidim.meeting`: `componentId`, `reference`, `publishedAt`, `startTime`, `endTime`, `closed`,
  `closedAt`, `withdrawn`, `withdrawnAt`, `privateMeeting`, `transparent`, `typeOfMeeting`
  (plain); `address`, `title`, `description`, `location`, `closingReport` (committed). The
  revision and the source time are both `updatedAt`.
- `mediawiki.revision`: `pageId`, `revid`, `parentId`, `timestamp`, `sha1`, `length` (plain);
  `user`, `comment` (committed). The revision is `revid`; the source time is `timestamp`. The
  page's title and namespace are not part of the item: a move renames every past revision's
  page, and a revision is immutable. A revision whose text the wiki hides (`sha1` withheld) is
  not served, so it is tombstoned if it was observed and appends nothing until it is shown; a
  revision whose author or summary alone is hidden changes without a new revision, which the
  chain records as it would any such change.
- `mediawiki.file`: `pageId`, `timestamp`, `sha1`, `size`, `mime`, `revid` (plain); `name`,
  `user`, `document` (committed). One version of a file in the library (a file page in the wiki's
  library category): `timestamp` is when the version was uploaded, `sha1` the wiki's SHA-1 of its
  bytes, `revid` the file page's revision the description was read from, and `document` the
  parameters of the page's document template as written (every parameter, by name). The id is
  the page id and the upload time, joined by `@`; the creation marker is the upload time. The
  revision is `revid`, so a change to the description is a supersession of every version; the
  source time is the later of the upload and that revision. A version the wiki no longer serves
  (deleted, or its file hidden), or a file that leaves the library's category or the wiki, is
  tombstoned.
- `dspace.item`: `uuid`, `handle`, `lastModified`, `accessioned`, `inArchive`, `withdrawn`,
  `discoverable`, `versionNumber` (plain; `accessioned` is the item's `dc.date.accessioned`,
  `versionNumber` is null for an item never versioned); `name`, `entityType`, `metadata` (every
  field with its values and their languages) (committed). The revision and the source time are
  both `lastModified`. An item DSpace no longer serves, or serves withdrawn, is tombstoned with
  its files; an older version that left the archive for a newer one is still served, and its
  change is a supersession, never a tombstone. An item DSpace serves but no longer lists (an
  older version, an item made undiscoverable) is not read again until it is listed again.
- `dspace.bitstream`: `uuid`, `itemUuid`, `bundleName`, `sequenceId`, `sizeBytes`, `md5`
  (DSpace's own checksum), `sha256` (the record's digest of the bytes as served) (plain);
  `name` (committed). The creation marker is the uuid of the item the file was attached to,
  which never changes. DSpace versions the item, not the file, so the revision and the source
  time are both the item's `lastModified` at the observation: a file renamed is superseded,
  and bytes served differently under the same checksum and item state are divergence. A file
  whose checksum and size DSpace reports unchanged is not downloaded again. A file DSpace lists
  but whose bytes it withholds when the record first reads it appends nothing until it is
  served; one withheld after it was recorded stays recorded, since bytes DSpace reports
  unchanged are not read again.
- `chatwoot.message`: `conversationId`, `inboxId`, `messageType`, `createdAt`, `private`
  (plain); `content`, `contentType`, `senderType`, `senderId` (committed). Chatwoot
  serves no update time for a message and offers no way to edit one, so the revision and the
  source time are both `createdAt`, and a message whose content changes is divergence. A
  private note is never observed. A message Chatwoot keeps in place as deleted is not served,
  so it is tombstoned if it was observed and appends nothing otherwise.
- `odk.submission`: `projectId`, `formId`, `formVersion`, `submittedAt`, `updatedAt`, `edits`,
  `reviewState`, `attachmentsExpected`, `attachmentsPresent`, `attachments` (the digests of the
  files Central holds, by name; a file still pending has none) (plain); `instanceId`,
  `submitterId`, `submitterName`, `deviceId`, `status`, `fields` (the form's data as the OData
  feed gives it, one value) (committed). The id is the original instance id (`__id`), which
  every edit keeps, and the creation marker is `submittedAt`; the revision is the current version's instance id
  (`meta.instanceID`) with the count of files Central holds and the review state, since a file
  can arrive and a review be made without a new version; the source time is `updatedAt`, or
  `submittedAt` until the first edit. A submission Central has deleted leaves the feed and is
  not served by id, so it is tombstoned once two sweeps miss it and a direct read confirms it;
  one deleted before the record saw it appends nothing. A file uploaded again under
  a name already hashed is not read again.

Everything else is committed: every title, body, answer, comment, message, description, name,
metadata value, form field and author, because free text carries names.

_The allowlist is closed. A field that a product adds later is committed until a new
specification version names it._

### 6.3 Commitments

A commitment over a field is

```
HMAC-SHA256(key = salt, message = canonical({ "field": <field name>, "value": <value> }))
```

written as a digest. The field name is the domain tag: equal values in different fields, or in
different items, never yield the same commitment. The value is the field's value exactly as the
product gave it, structured values included, with only the number rule of section 4.2 applied; a
committed timestamp is not normalised, since the record cannot know which committed fields are
times.

`committed` maps each committed field name to its commitment, with the field names as keys.

### 6.4 Salts

Each item has one salt of 32 random bytes, drawn when the item is first committed and held by
the record in a store the public reader cannot read. Every commitment for the item, in every
entry, uses that salt. Nothing ever restores a value from a commitment: the salt is the only key,
and a salt is never written into an entry, an export, a receipt or a log.

## 7. Private entries

An item from a private stakeholder space is not committed field by field. It is buffered and
appended as one entry of event `private`:

- `identity` is `null` and `sourceTime` is `null`;
- `payload` is `HMAC-SHA256(key = salt, message = canonical(<the whole item>))`, with the item's
  salt as in section 6.4;
- `recordTime` is the checkpoint day (section 4.1) of the checkpoint the entry precedes.

All private entries of a day are appended together, in an order chosen at random, immediately
before that day's checkpoint. _What an outsider can learn is the number of private entries per
day; nothing else._

A private item that disappears from its product appends nothing: no entry names it, so no entry
can say it is gone, and what the batch committed stays committed.

## 8. Redaction and divergence

**Erasure** destroys an item's salt and appends a `redaction` entry for its identity whose payload
names the destroyed salt by its fingerprint (section 5.2). An item the chain has only ever carried
as private entries has its salt destroyed and no redaction appended: a redaction would publish the
identity those entries withheld, and its commitments can no longer be opened either way. Earlier entries for the item keep their
commitments, which nothing can now open; the chain stays valid. A later observation of the item
appends its committed form with `committed: null`: structural fields only, and never a new salt.

An erasure is preceded on the chain by an `erasure-approved` operator entry, and a disclosure of
who is behind a contribution is recorded as a `de-anonymisation` operator entry. Each commits to
the two approvers, the basis and what was approved, under the record's governance procedures. Like
every operator entry, its payload is a digest: the chain shows that the approval was given and
when, and whoever holds the declaration can show what it said. _A redaction of an item the chain
names follows its approval; an item carried only privately has the approval and no redaction._

**Divergence** is any of: an identity's `id` seen with a different `creationMarker`; a payload
change without a change of `revision`; a `sourceTime` earlier than the item's last `sourceTime`;
a restore of the record from a backup. Each appends a `divergence` entry. After a
`source-change-declared` operator entry naming a product upgrade, a payload change without a
revision change appends `superseded` rather than `divergence` until the next observation with a
new revision.

## 9. Verification

Given the entries in sequence order and optionally the last entry of an earlier verified range
(the entry the export continues from), a verifier walks the entries and checks each in this
order, reporting the first failure with its kind and the sequence of the entry at fault (the
position expected, when the entry carries no usable sequence):

1. `spec` equals a version the verifier implements (kind `spec`).
2. The body has the shape of section 5: known event type, positive integer sequence, digests
   where digests are required, normalised timestamps, an identity exactly when the event is an
   item event, no source time on a private entry (kind `shape`).
3. `sequence` is the expected sequence: 1 at genesis or the earlier range's last sequence plus
   one, then previous plus one (kind `sequence`).
4. `previous` equals the `hash` of the entry before, or the genesis value (kind `previous`).
5. `hash` equals the digest of the canonical body (kind `hash`).

On success the verifier reports the number of entries, the head hash and the number of
`redaction` entries seen. A verifier fails on a gap in sequence; it does not fail on a gap in
calendar time.

## 10. Checkpoints and receipts

### 10.1 The Merkle tree of a range

The entry hashes of a range, in sequence order, are the leaves of the Merkle tree of RFC 6962
section 2.1, with SHA-256:

- the hash of an empty range is the digest of the empty string;
- the hash of one leaf is the digest of the byte `0x00` followed by the 32 leaf bytes;
- the hash of `n > 1` leaves is the digest of the byte `0x01` followed by the hash of the first
  `k` leaves and the hash of the rest, where `k` is the largest power of two below `n`.

The **audit path** of the leaf at position `m` (counted from zero) is the list of sibling hashes
from the leaf upwards, as RFC 6962 section 2.1.1 defines it: empty for a range of one; otherwise
the path within the half that holds the leaf, followed by the hash of the other half.

_A hash chain alone would make a proof of one entry as long as the range; the tree makes it
logarithmic, and the RFC's construction is one an implementer can take from the text._

### 10.2 Checkpoints

A checkpoint closes a range of sequences and is identified by the range it closes. Its body is a
plain object with exactly these properties:

| Property   | Type                 | Meaning                                                                                                                                           |
| ---------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spec`     | string               | The specification version.                                                                                                                        |
| `from`     | integer ≥ 1          | The first sequence of the range: the previous checkpoint's `to` plus one, or 1 for the first.                                                     |
| `to`       | integer ≥ `from` - 1 | The last sequence of the range; `from` minus one when the day closed with no entries.                                                             |
| `day`      | checkpoint day       | The day the range closes on (section 4.1).                                                                                                        |
| `previous` | digest or `null`     | The `hash` of the checkpoint before; `null` for the first.                                                                                        |
| `head`     | digest               | The `hash` of the last entry of the range; for an empty range, the `head` of the checkpoint before, or the genesis value for a first empty range. |
| `root`     | digest               | The Merkle root of the entry hashes of the range (section 10.1).                                                                                  |

The checkpoint as published adds `hash`: the digest of the canonical form of the body. Every
private entry of the day (section 7) is appended before the day's checkpoint closes.

`head` and `root` say different things: `root` fixes the content of the range and is the same
constant for every empty range, while `head` says where the entry chain stood when the day closed
and carries forward through empty days.

Checkpoint ranges are contiguous and a verifier fails on a range gap, not on a calendar gap: a
day without a checkpoint is a fact to report, not a broken chain. A checkpoint's signature
(section 10.6) and timestamps (section 10.8) are carried beside it, outside its hash.

### 10.3 Receipts

A receipt proves that an entry exists at its sequence under a checkpoint. It is a plain object
with exactly these properties:

| Property     | Type              | Meaning                                                           |
| ------------ | ----------------- | ----------------------------------------------------------------- |
| `spec`       | string            | The specification version.                                        |
| `entry`      | entry (section 5) | The entry, as published, `hash` included.                         |
| `checkpoint` | checkpoint (10.2) | The checkpoint whose range holds the entry, `hash` included.      |
| `path`       | list of digests   | The audit path of the entry's hash within the checkpoint's range. |

A receipt says nothing about content beyond what the entry itself shows, and never carries a
salt. A receipt for a private entry shows an entry with no identity; it is issued only through
the record's internal interface to the facilitator tool, never through the public lookup.

### 10.4 Verifying a checkpoint or a receipt

A checkpoint verifies when it has exactly the properties of 10.2 with their types, its `spec` is
implemented, its `day` is a checkpoint day, and its `hash` is the digest of its canonical body.
As the successor of another checkpoint it must also start at that checkpoint's `to` plus one,
name that checkpoint's `hash` as `previous`, close on a later day, and, when its range is empty,
carry that checkpoint's `head` forward (the genesis value for a first empty range). Given the entries of its range, its `root` must
equal the Merkle root of their recomputed hashes and its `head` the last of them.

A receipt verifies when it has exactly the properties of 10.3, its entry verifies on its own
(section 9, steps 1, 2 and 5), its checkpoint verifies on its own, the entry's sequence lies in
the checkpoint's range, and the audit path leads from the entry's hash at position
`sequence - from` in a range of `to - from + 1` leaves to the checkpoint's `root`. The failure
kinds are `shape`, `entry`, `checkpoint`, `range` and `path`.

### 10.5 The export

A day's export is a folder named by the day's date, `YYYY-MM-DD/`, holding `entries.ndjson`,
the entries of the checkpoint's range in sequence order, one JSON object per line and nothing
for an empty range; `checkpoint.json`, the checkpoint as one JSON object; and, once they exist,
`signature.json` (section 10.6) and the timestamp files of section 10.8. Beside the day folders,
`keys/<keyId>.json` holds each signing key and `rotations/YYYY-MM-DD.json` each rotation
(section 10.7), named by the day the new key takes over. Every object is written once and never
changed. A verifier reads the entries as section 9 describes, continuing from the previous day's
last entry, and checks the checkpoint as section 10.4 describes against the previous day's
checkpoint and the entries. Nothing else is exported: no salt, no raw item.

### 10.6 Checkpoint signatures

A checkpoint is signed with ECDSA over the NIST P-256 curve with SHA-256 (`ES256`). The signed
bytes are the UTF-8 bytes of the canonical form (section 3) of this statement:

```
{ "purpose": "dbc.checkpoint", "spec": <specification version>, "checkpoint": <the checkpoint's hash> }
```

_Naming the purpose means a signature over a checkpoint can never be presented as a signature
over anything else the same key signs, such as a key rotation._

The signature is published as `signature.json` in the day's folder, a plain object with exactly
these properties:

| Property     | Type   | Meaning                                                                            |
| ------------ | ------ | ---------------------------------------------------------------------------------- |
| `spec`       | string | The specification version.                                                         |
| `checkpoint` | digest | The `hash` of the checkpoint it signs.                                             |
| `keyId`      | digest | The signing key (section 10.7).                                                    |
| `algorithm`  | string | `ES256`.                                                                           |
| `signature`  | string | The ECDSA signature, DER-encoded (as OpenSSL and key services give it), in base64. |

The record signs each checkpoint once it has closed and retries until the signature succeeds, so
the latest checkpoint may be published before its signature. A missing signature on the latest
checkpoint is reported; a missing signature on any earlier checkpoint, a signature that does not
verify, or one by any key but the key of the checkpoint's day, is a failure. Otherwise an export
with its signatures removed, or a rewritten chain left unsigned, would verify.

### 10.7 Signing keys and rotation

Each signing key is published as `keys/<keyId>.json`, a plain object with exactly these
properties:

| Property    | Type           | Meaning                                                            |
| ----------- | -------------- | ------------------------------------------------------------------ |
| `spec`      | string         | The specification version.                                         |
| `keyId`     | digest         | The digest of the DER bytes of `publicKey`.                        |
| `algorithm` | string         | `ES256`.                                                           |
| `publicKey` | string         | The key's DER SubjectPublicKeyInfo, in base64; a P-256 public key. |
| `from`      | checkpoint day | The first checkpoint day the key signs.                            |

A key hands over to the next by a rotation, published as `rotations/YYYY-MM-DD.json` and also
recorded on the chain as a `key-rotation` operator entry, a plain object with exactly these
properties:

| Property     | Type           | Meaning                                                                      |
| ------------ | -------------- | ---------------------------------------------------------------------------- |
| `spec`       | string         | The specification version.                                                   |
| `from`       | digest         | The key handing over.                                                        |
| `to`         | digest         | The key taking over.                                                         |
| `day`        | checkpoint day | The new key's `from`: the first day it signs, later than the old key's.      |
| `signatures` | object         | `from` and `to`: each key's signature (as in 10.6) over the statement below. |

Both keys sign the canonical form of:

```
{ "purpose": "dbc.key-rotation", "spec": <version>, "from": <old keyId>, "to": <new keyId>,
  "day": <day>, "publicKey": <the new key's publicKey> }
```

The **key history** is the first key, the one no rotation leads to, followed by each key a
rotation hands over to, in order. It is valid when every key record is well formed, every
rotation names published keys, takes effect on the new key's `from` and later than the old
key's, and carries both signatures, each key is handed over at most once, and every key is
reached from the first. The key of a checkpoint day is the last key in the history whose
`from` is not after it: a key signs from its own first day until the day before its
successor's, and never after.

The export cannot vouch for its own first key. A verifier takes the first key's `keyId` from a
source other than the export (the project's published documents, the reviewer's report) when it
has one, and otherwise reports that it trusted the first key as published.

### 10.8 Timestamps

A signature shows who closed a checkpoint; it cannot show when, since whoever holds the key could
sign any history later. Each checkpoint is therefore timestamped by independent RFC 3161
authorities, two where the record can reach two.

The datum each timestamp covers is the checkpoint's `hash`: the request's `messageImprint` is
SHA-256 with the 32 bytes of `hash` as its `hashedMessage`, so the token attests the time of the
checkpoint's canonical body. Each request carries a nonce and asks the authority to include its
certificates. Each answer is published in the day's folder as `timestamp-<authority>.json`, a
plain object with exactly these properties:

| Property     | Type   | Meaning                                                                                             |
| ------------ | ------ | --------------------------------------------------------------------------------------------------- |
| `spec`       | string | The specification version.                                                                          |
| `checkpoint` | digest | The `hash` of the checkpoint the token covers.                                                      |
| `authority`  | string | The authority's name in this record: lower-case letters, digits and hyphens, as in the file's name. |
| `url`        | string | Where the request was sent.                                                                         |
| `response`   | string | The authority's answer, the DER-encoded `TimeStampResp`, in base64.                                 |

_The answer is kept whole and unaltered, so it can be handed to any RFC 3161 tool: decoded from
base64 into a file, `openssl ts -reply -in <file> -text` prints it and
`openssl ts -verify -digest <hash> -in <file> -CAfile <the authority's root>` checks it._

A timestamp holds when:

1. the answer is a well-formed response whose status is granted, carrying a signed token of
   timestamp information;
2. the token's imprint is SHA-256 and its hashed message is the checkpoint's `hash`, and the
   checkpoint's `hash` is the digest of its own canonical body;
3. the token's signature holds under the certificate it carries, that certificate is issued for
   timestamping (the extended key usage `id-kp-timeStamping`) and was valid at the attested time;
4. the attested time is not before the end of the day the checkpoint closes, allowing five
   minutes between two honest clocks. _A checkpoint cannot exist before its day is over; a token
   dated earlier means the record closed a day that had not ended._

The record makes the same checks, with the nonce of its request, before it publishes an answer;
one that fails is not published, and the checkpoint stays without that authority's timestamp
until a later attempt succeeds.

The export cannot vouch for an authority any more than for its own first key. A verifier given
the authorities' root certificates, obtained from the authorities themselves, also requires each
token's certificate to lead to one of them; without them it checks each token against the
certificate it carries and reports that it did so.

OpenTimestamps proofs and snapshots of the public pages are not part of this revision.

### 10.9 Verifying an export

A verifier given an export (section 10.5) and, when it has one, a trusted first key:

1. builds the key history from `keys/` and `rotations/` (section 10.7), anchored on the trusted
   key when it has one; any fault is a failure of kind `keys`;
2. takes the day folders in date order and, for each, checks the checkpoint against the one
   before (section 10.4, kind `checkpoint`), the entries against the chain so far (section 9,
   kinds `spec`, `shape`, `sequence`, `previous`, `hash`) and against the checkpoint's range
   (kind `range`), and the signature against the key of the checkpoint's day (section 10.6,
   kind `signature`), and each timestamp published for the day (section 10.8, kind `timestamp`);
3. checks that each `redaction` entry names an item observed by an earlier entry (kind
   `redaction`), and reports every redaction;
4. fails if any checkpoint but the latest is unsigned (kind `signature`), and reports the latest
   if it is, each checkpoint with fewer than two timestamps, whether the
   timestamps were anchored on roots it was given, and each calendar day between two checkpoints
   that has none of its own.

A verifier stops at the first failure in the chain, since nothing after it can be trusted; a
timestamp that fails is reported with every other that does. It needs no network for any of this.

## 11. Test vectors

To be added before the freeze: a genesis entry, a three-entry chain, a committed item with its
salt, and a private entry, each with every intermediate string and digest.
