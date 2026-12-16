# Chiến hồn (战魂) protocol and server rules

Server module: `server/src/gameplay/chien-hon.cjs`. Balance file: `server/data/chien-hon.json`.
Tests: `server/tests/chien-hon.test.cjs`.

## Sources

- **Wire format** comes from the mirrored client, build `7c1bebf98598`: `chunk-IK26TID3.js`
  (packet id tables `W`/`z`, readers `x` soul record, `Y` bag item, `j` inlay info, `Q` board
  soul, `F` shop row, bag constants) and `main.js` (board, shop, socket wiring
  `a97({name:"chienhon"})`, devour comparison `MJ`).
- **Soul catalogue** comes from `resolved-data/publisher/goods.json`, kind 48: `320001` Ách Vận
  (quality 1, sell only), then 12 kinds x 6 tiers from `320002`. Tier 0..4 = quality 2..6
  (trắng, lam, lục, tím, cam), tier 5 = Đỏ (shop only). Kind order maps to client attribute codes
  `[1, 2, 4, 3, 25, 32, 31, 33, 34, 5, 7, 6]`.
- **Refusal texts** are the volamcm notice table (2099-2118, 1159-1161, 2170, 2171, 3387, 3388,
  2107); ids are noted next to each use in the module.
- **LOCAL**: every number in `server/data/chien-hon.json` (NPC names, costs, odds, stat values,
  experience curve, prices, hole count per level band). No original table was ever captured and
  none exists on GitHub (searched 2026-12-16).

## Packets

Server → client:

| id | name | body |
|---|---|---|
| 2780 | Bag | full soul bag (slots 600-619, upgrade slot 620) |
| 2781 | BagItem | one soul record |
| 2782 | BagRemove | i16 slot |
| 2783 | InlayInfo | holes and inlaid souls of one worn piece |
| 2784 / 2785 / 2786 | Inlay / Move / Remove result | u8 result |
| 2800 | Panel | board (up to 20 souls), NPC lit flags, points, stones |
| 2801 / 2802 | Pick / Sell | result for one board soul |
| 2803 | NewGem | soul hunted on the board |
| 2804 | PointCopper | points and copper after a click |
| 2805 | ShopList | Đỏ shop page |
| 2806 / 2807 | GemToStone / StoneToGem | result |

Client → server (fixed sizes validated in `codec.cjs` via `chienHonSizes`):

| id | name | body |
|---|---|---|
| 2790 | DevourAll | i16 target slot |
| 2791 | Lock | i16 slot, u8 lock |
| 2792 | InlayOpen | i32 roleId, u8 equip position |
| 2793 | Inlay | u8 equip, u8 hole, i16 bag slot |
| 2794 | InlayMove | u8 equip, u8 from hole, u8 to hole |
| 2795 | InlayRemove | u8 equip, u8 hole, i16 bag slot |
| 2810 | PanelOpen | empty |
| 2811 / 2812 | Pick / Sell | i32 board soul id |
| 2813 | Click | u8 npc, u8 borrow |
| 2814 | Auto | u8 npc |
| 2815 | ExchangePoint | empty |
| 2816 | ChieuHon (TPoint summon) | empty |
| 2817 | OrangeCard | empty (no card item exists locally; refused) |
| 2818 | ShopList | 4 or 8 bytes |
| 2819 | GemToStone | 8 bytes |
| 2820 | StoneToGem | 4 bytes |

Moving a soul inside the bag uses the generic item move C261 with bag type 7
(`i16 from · u8 7 · i16 to`).

An item instance's `cvFlags` byte sets bit `0x80` when at least one soul is inlaid
(`inventory.cjs` `writeInstanceTail`).

## State

`role.chienhon = { board, npcs, bag, points, stones, tid }`. Inlaid souls live on the worn item:
`item.souls = [{ id, level, cur, hole }]`.

## Rules (LOCAL)

- Holes on a worn piece: `min(8, 1 + min(6, floor(limitGrade / 20)) + (ascended ? 1 : 0))`.
- Soul level 1..10; exp to next level `expBase * level * (level + 1)`. Devouring feeds the
  stronger soul (higher quality, then higher or equal level) with the other's exp.
- Value: `base[attr] * tierMult[tier] * (1 + levelStep * (level - 1))`, summed into `stats()`
  (atk, def, crit, dodge, hp, mp). Codes 25 and 31-34 are percentage resists that combat does not
  model yet: shown in the tooltip, no effect.
- Five board NPCs; each click costs copper, rolls a quality by the NPC's weights and may light the
  next NPC (`advance`). "Mượn lực" (borrow) is not available.
