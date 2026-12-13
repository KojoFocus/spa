# SPA game rules (engine reference)

This file is the authoritative description of the rules that `src/engine` implements.
Each rule is tagged with its source:

- **[spec]**: stated in the product brief.
- **[proto]**: established by the SPA 1.1 solo prototype (`legacy/public/solo.html`), kept as-is.
- **[owner]**: confirmed by the game's owner (December 2026). Where this differs from the prototype, the prototype's behaviour is noted and stays available in `src/engine/rules.ts`.
- **[decision]**: an engineering decision where the brief and the prototype are silent. It can be changed.
- **[unconfirmed]**: a rule that still needs confirmation from the game's owner. It has a default and is configurable in `src/engine/rules.ts`.

## 1. Deck

- 35 cards: spades, hearts, clubs and diamonds, ranks 6, 7, 8, 9, 10, J, Q, K, A. The ace of spades is removed. There are no jokers. [spec]
- Hierarchy: A > K > Q > J > 10 > 9 > 8 > 7 > 6. There is no trump suit. A card can only beat a lower card of the same suit. [spec]
- Card ids are two characters, rank then suit: `6S`, `TH` (ten of hearts), `QC`, `AD`.

## 2. Dealing and the starting player

- Each player receives five cards. The dealer deals: 3 to the opponent, 3 to themselves, 2 to the opponent, 2 to themselves. [spec]
- The winner of a round shuffles (when they choose to, or must) and deals the next one. The first dealer of a match is random. [owner]
- A match begins with the full deck on the table: the first dealer shuffles it (as many times as they like) and deals round 1. Online, if the first dealer is idle past the grace period, the other player may shuffle and deal for them; the deal still counts as the dealer's. [owner][decision]
- The player who did not deal, the loser of the previous round, leads the first trick. [spec][owner]
- After a successful Ogban claim, the claimant deals and the offender leads the next round. [proto][owner]

## 3. Stock and shuffling

- Undealt cards stay in the stock between rounds. Played and exchanged cards go to the discard pile and do not come back until a shuffle. [spec]
- A round needs 10 cards. When the stock holds fewer than 10 cards, the next round can only be dealt after a shuffle, and the players are prompted to shuffle. [spec][proto]
- Players may shuffle voluntarily between rounds. Shuffling gathers all 35 cards and clears the played-card area. [spec]
- The deck is never reshuffled during a round. [spec]
- Only the dealer, the round winner, may shuffle between rounds or deal. They choose Deal or Shuffle & deal. [owner]
- Online, the winner deals once the loser has confirmed the round review (Ready), or when a grace period has passed. A loser who has confirmed may deal for an idle winner after the grace period. [decision]
- Against the computer, the player closes the review with Next round when the computer won, and the computer shuffles only when the stock is too low. [decision]

## 4. Playing tricks

- The starting player leads the first trick. The winner of each trick leads the next. [spec]
- Players must follow the led suit when they can. The interface and the engine do **not** prevent an off-suit card: this is what makes Ogban possible. [spec]
- An off-suit card cannot win. The trick goes to the higher card of the led suit. [spec]
- The winner of the fifth (final) trick wins the round. [spec]

## 5. Scoring

Points for a winning card in the final trick: [spec][proto]

| Winning card | Points |
|---|---|
| 6 | 3 |
| 7 | 2 |
| 7 that cuts an opponent's led 6 of the same suit | 1 |
| Any higher card | 1 |

Low-card chain: walking back from the final trick, each consecutive trick that the round winner won with the **same** low card rank as the final trick adds its points. [spec][owner]

- Two sixes = 6, three sixes = 9, two sevens = 4.
- Mixed 6s and 7s do not chain: only the most recent counts. 7 then 6 = 3; 6 then 7 = 2; 6, 7, 7 = 4 (the two sevens).
- A 7 that cuts an opponent's led 6 is like any other card, wherever it happens: it adds nothing to a chain and the chain stops there, so only the cards after it count. 7 cutting a 6, then 7 = 2; 7, 7 cutting a 6, then 7 = 2; 7, then 7 cutting a 6 in the final trick = 1. A led 7 that the opponent's 6 falls on is not a cut. [owner] Configurable: `rules.cutSevenPlain` (default `true`; `false` restores the prototype, where a cutting 7 added 1). A match already in progress when this rule arrived moves to it from its next action, and the scores so far stand.
- The prototype chained any 6 or 7 from trick 4 only (6 then 7 = 5). `rules.lowCardChainSameRank = false` with `rules.lowCardChainLength = 2` restores it.

## 6. Dry

- One Dry action. A player selects one or more cards from their hand in their intended playing order. The first card is shown to the opponent and the rest stay hidden. [spec]
- Only sixes and sevens can be dried. [owner] Configurable: `rules.dryLowCardsOnly` (default `true`). A match already in progress when this rule arrived moves to it from its next action: a declared dry with a higher card is dropped, and earlier tricks and scores stand.
- A dry can be declared before a trick begins, meaning no card of the current trick has been played, even when the opponent is due to lead. Once the lead card is on the table, the opportunity for that trick closes. [spec][proto]
- A declared dry is set aside on the table: the first card face up for both players to see, the rest face down. The opponent's dry sits beside their side of the trick until its cards are played, and play waits a moment when it is declared so it is seen before the trick goes on; a player's own dry sits above their hand. A dried card keeps a Dry mark when it is played into the trick, and the round summary shows every dry's cards. The computer decides its dry once, before the first trick of each round, so its dry is on the table for the whole round; when the player leads that trick, the lead waits until the computer has decided. [owner]
- In the declared order, two consecutive cards may not share a suit unless a card of another suit sits between them: `6♠ 7♠` is invalid, `6♠ 7♥` is valid, `6♠ 7♦ 7♠` is valid. [spec][proto]
- A declaration can be withdrawn at any time during play. A player holds at most one declaration; to change it, withdraw it and declare again before a later trick. [proto]
- **Success:** the player wins the round, and their last *N* tricks (N = number of declared cards) were all won with declared cards. [proto]
  - [owner] The declared cards count in **any order** within those last N tricks. The declared order decides only which card is exposed. Configurable: `rules.dryStrictOrder` (default `false`).
- **Value of a successful dry:** each dry trick's points are doubled, for any number of cards, so a triple or quadruple dry is also ×2. [proto][owner] A dry trick whose winning card has the same suit as the next dry trick's winning card does not count, which can only happen when the cards are played out of the declared order. [proto]
  - Single 6 = 6. Single 7 = 4. A 6 and a 7 = 10. `6♠ 7♦ 7♠` = 2 × (3 + 2 + 2) = 14.
  - A dried 7 that cuts a 6 is like any other card too. [owner] Cutting before the final trick, it earns nothing and only the dried cards after it count, doubled: 7 cutting a 6, then 6 = 6. Cutting in the final trick, it scores 1 and the dry does not hold. [owner]
- A low-card chain that runs back before the dry tricks adds those tricks' points, undoubled. [proto] for a single dry; [decision] for longer chains.
  - Single dry 6 after a trick-4 win with a 6 = 6 + 3 = 9. After a trick-4 win with a 7 it is mixed, so 6. Three sixes with the last two dried = 2 × (3 + 3) + 3 = 15.
- A failed dry scores the round normally. There is no extra penalty. [spec]

## 7. Ogban

- An **offense** occurs when a player plays an off-suit card while holding a card of the led suit. The engine records it privately and never shows it to the opponent. [spec][proto]
- The offense is **proven** when the offender later plays a card of the suit they failed to follow, in the same round. Everything the claimant needs to see is public, so a claim never reveals hidden cards. [spec][proto]
- The opponent must notice and claim it. A successful claimant chooses: **+3** to their own score, or **−3** to the offender's score. Negative scores are allowed. [spec]
- After a successful claim both players see the evidence replayed: the trick where the suit was not followed and the later card of that suit. [owner]
- After a successful claim the round ends immediately. Dry declarations are cleared and all cards go to the discard pile. The next round is dealt from the remaining stock, or after a shuffle. The match is checked for completion. [spec]
- Each offense can be claimed once. Offenses that are never claimed have no effect. [spec]
- [decision] Claim window: during play, and during the round-end review before the next deal. A proof can appear in the final trick, so the review window is needed. A claim during the review replaces that round's points. Online, the winner cannot deal until the loser confirms the review or a grace period passes, which gives the loser time to claim.
- [owner] A claim without proof is refused and has no penalty (as in the prototype). Configurable: `rules.falseOgbanPenalty` (default 0).

## 8. Card exchanges

These happen before the first trick of a round, during the exchange phase.

- **No Ten:** all five cards are below 10. **Same suit:** all five cards share one suit. Same suit takes precedence when both apply. [spec][proto]
- The stock must hold at least 2 cards. Two cards go to the discard pile face down and are replaced by the top two stock cards. The exchange can be repeated while the hand still qualifies. The player may always keep their hand. [spec][proto]
- **Same suit** is a blind exchange: the opponent picks two of the requester's cards without seeing their faces. The cards are presented in a random order. [spec]
- **No Ten:** [owner] the player who did not deal picks the two cards. If the opponent dealt, the requester picks their own two. If the requester dealt, the opponent picks two of the requester's cards blind, as in Same suit. `rules.noTenSelector = 'nonDealer'`. Alternatives: `'self'` (the requester always picks, as in the prototype) and `'opponent'` (the opponent always picks blind).
- Exchanges are explicit actions with confirmation. Dragging a card can never trigger an exchange.

## 9. Match

- The target score is any positive integer. The first player to reach it or pass it wins. [spec]
- [decision] The match is decided when the round-end review closes, which lets an Ogban against the round winner still count.
- A player may resign. The opponent wins and the record notes a forfeit. [decision]

## 10. Team matches [decision]

- 2v2, 3v3 and 4v4. Team A member *i* plays Team B member *i* in parallel head-to-head matches, all with the same target.
- Format `wins` (default): the team that wins more tables wins. Ties are broken by aggregate points, then the result is a draw.
- Format `points`: the team with more aggregate final points wins. Ties are broken by tables won, then the result is a draw.

## 11. Tournaments [decision]

- Single elimination for individuals or teams. Each team tie is a team match using the format above.
- The bracket size is the next power of two at or above the number of entrants (2, 4, 8 or 16). Top seeds receive byes.
- Seeding: random (default), registration order, or by record (win rate across saved matches).
- The host can award a walkover when a match is abandoned or a participant is absent.

## 12. Three and four players (not implemented)

The engine stores seats as arrays, but the following are unresolved and the server currently allows two players per table:
- the dealing order for 3 or 4 players
- the deck size per round (15 or 20 cards from a 35-card deck)
- who may claim an Ogban
- how the final-trick scoring applies when more than two cards are on the table
