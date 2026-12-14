import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // Users authenticated via GitHub
  users: defineTable({
    githubId: v.string(),
    username: v.string(),
    name: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    email: v.optional(v.string()),
  }).index("by_github_id", ["githubId"]),

  // Games created by users
  games: defineTable({
    creatorId: v.id("users"),
    title: v.string(),
    description: v.string(),
    shortCode: v.string(), // Short URL code for sharing
    referenceImageUrl: v.string(), // The target image to recreate
    hexColors: v.array(v.object({
      name: v.string(), // e.g., "Background", "Primary Text", "Button"
      hex: v.string(),  // e.g., "#FF5733"
    })), // Color palette hints with names
    requirements: v.optional(v.string()), // Additional requirements
    durationMinutes: v.number(), // Default 15 minutes
    status: v.union(
      v.literal("draft"),
      v.literal("lobby"),
      v.literal("active"),
      v.literal("voting"),
      v.literal("finished")
    ),
    // Which voting system to use once the game reaches the "voting" status.
    // "classic" = judge tokens + 1-10 scoring (original). "participant" = blind
    // peer voting where every player gets ranked 1st/2nd votes. Absent = classic.
    votingMode: v.optional(
      v.union(v.literal("classic"), v.literal("participant"))
    ),
    // Host-driven sub-phase for participant voting:
    // "presentation" (host walks through submissions) -> "voting" (votes open)
    // -> "reveal" (votes closed, host reveals 3rd-to-1st).
    votingPhase: v.optional(
      v.union(
        v.literal("presentation"),
        v.literal("voting"),
        v.literal("reveal")
      )
    ),
    // How many podium places the host has revealed so far (0..3). Drives a
    // synced reveal: every participant's screen mirrors the host's progress.
    revealStep: v.optional(v.number()),
    // "classic" (default, also when missing) or "christmas" (Santa's Hidden
    // Workshop: 3 levels scored by /api/render). Never holds level solutions:
    // this doc is sent to every client.
    gameMode: v.optional(v.union(v.literal("classic"), v.literal("christmas"))),
    // Christmas: set when the final checks at 0:00 start / finish.
    finalizingAt: v.optional(v.number()),
    finalizedAt: v.optional(v.number()),
    startedAt: v.optional(v.number()), // Timestamp when game started
    endedAt: v.optional(v.number()), // Timestamp when game ended
  })
    .index("by_short_code", ["shortCode"])
    .index("by_creator", ["creatorId"])
    .index("by_status", ["status"]),

  // Assets for a game (images, fonts, etc.)
  assets: defineTable({
    gameId: v.id("games"),
    shortCode: v.string(), // Short code for easy insertion
    name: v.string(),
    url: v.string(), // Public URL to the asset
    type: v.union(v.literal("image"), v.literal("font"), v.literal("other")),
  })
    .index("by_game", ["gameId"])
    .index("by_short_code", ["shortCode"]),

  // Players who joined a game
  players: defineTable({
    gameId: v.id("games"),
    userId: v.optional(v.id("users")), // Optional for guest players
    handle: v.string(), // Display name in the game
    joinedAt: v.number(),
    isActive: v.boolean(),
  })
    .index("by_game", ["gameId"])
    .index("by_user_and_game", ["userId", "gameId"]),

  // Player entries (their submissions)
  entries: defineTable({
    gameId: v.id("games"),
    playerId: v.id("players"),
    html: v.string(), // The submitted HTML code
    submittedAt: v.optional(v.number()),
    isSubmitted: v.boolean(),
    totalScore: v.number(), // Calculated score
    maxStreak: v.number(), // Highest streak achieved
    totalKeystrokes: v.number(),
    // Live state pushed during play so the host can watch a real-time overview.
    liveScore: v.optional(v.number()), // current score while coding
    currentStreak: v.optional(v.number()), // current (not max) streak
    powerMode: v.optional(v.boolean()), // currently in power mode
  })
    .index("by_game", ["gameId"])
    .index("by_player", ["playerId"]),

  // Progress snapshots for playback (saved every 15 seconds)
  progressSnapshots: defineTable({
    entryId: v.id("entries"),
    html: v.string(),
    streak: v.number(),
    powerMode: v.boolean(),
    keystrokeCount: v.number(),
    timestamp: v.number(), // Relative to game start
  }).index("by_entry", ["entryId"]),

  // Votes from game creator (and later guest judges)
  votes: defineTable({
    gameId: v.id("games"),
    entryId: v.id("entries"),
    judgeId: v.id("users"),
    score: v.number(), // 1-10 rating
    isWinner: v.boolean(),
  })
    .index("by_game", ["gameId"])
    .index("by_entry", ["entryId"])
    .index("by_judge_and_game", ["judgeId", "gameId"]),

  // Ranked peer votes for "participant" voting mode.
  // Each voter (a player) may cast up to two votes: rank 1 (first choice, 2 pts)
  // and rank 2 (second choice, 1 pt). A voter has at most one row per rank.
  participantVotes: defineTable({
    gameId: v.id("games"),
    voterPlayerId: v.id("players"), // the player casting the vote
    entryId: v.id("entries"), // the submission voted for
    rank: v.number(), // 1 = first choice (2 pts), 2 = second choice (1 pt)
  })
    .index("by_game", ["gameId"])
    .index("by_entry", ["entryId"])
    .index("by_voter_and_game", ["voterPlayerId", "gameId"]),

  // Christmas levels (public: never the hidden half).
  levels: defineTable({
    gameId: v.id("games"),
    order: v.number(), // 1-3
    title: v.string(),
    playerWrites: v.union(v.literal("html"), v.literal("css")),
    // The server half shown read-only (warm-up level), else "".
    visibleCode: v.string(),
    starterCode: v.string(),
    hints: v.array(v.string()),
    background: v.string(),
    targetImageUrl: v.string(),
    weight: v.number(), // points at 100%
    pacingMinutes: v.optional(v.number()),
  }).index("by_game", ["gameId"]),

  // The hidden half of each level. No public query reads this table.
  levelSecrets: defineTable({
    levelId: v.id("levels"),
    gameId: v.id("games"),
    hiddenCode: v.string(),
    // Extra hints that unlock with time; kept here so they never reach the
    // browser before their time.
    timedHints: v.optional(v.array(v.object({ afterMinutes: v.number(), text: v.string() }))),
  })
    .index("by_level", ["levelId"])
    .index("by_game", ["gameId"]),

  // A player's progress on one level. Only /api/render (server key) writes scores.
  levelProgress: defineTable({
    gameId: v.id("games"),
    entryId: v.id("entries"),
    levelId: v.id("levels"),
    code: v.string(),
    bestMatch: v.optional(v.number()),
    lastMatch: v.optional(v.number()),
    lastGrid: v.optional(v.array(v.number())),
    passedAt: v.optional(v.number()),
    lastImprovedAt: v.optional(v.number()),
    lastCheckAt: v.optional(v.number()),
    checks: v.number(),
  })
    .index("by_entry_level", ["entryId", "levelId"])
    .index("by_entry", ["entryId"])
    .index("by_game", ["gameId"]),

  // Vote tokens for guest judges
  voteTokens: defineTable({
    gameId: v.id("games"),
    token: v.string(), // Unique token for sharing
    label: v.optional(v.string()), // Optional label (e.g., "Judge 1")
    createdAt: v.number(),
    usedBy: v.optional(v.id("users")), // Once claimed by a user
    isActive: v.boolean(),
  })
    .index("by_game", ["gameId"])
    .index("by_token", ["token"]),
});
