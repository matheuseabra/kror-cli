# SKILLS.md

The code generation knowledge Kror applies when writing Swift. This document defines the patterns the LLM is instructed to follow, the prompt structure that enforces them, and the quality rules that distinguish production output from scaffolding.

---

## What "skill" means here

A skill is a named, prompt-enforced code pattern. When `code_writer` calls the LLM for a given action (e.g. `write_network_layer`), the system prompt contains the relevant skills for that action. Skills are not runtime logic — they are instructions baked into prompts.

---

## Skill: Swift Version Targeting

**Applies to:** all generated Swift files

Kror targets **iOS 17+ / Swift 5.10** exclusively. This is a deliberate constraint that simplifies everything downstream.

Rules enforced:
- Use `@Observable` macro, never `ObservableObject` + `@Published`
- Use `SwiftData` (`@Model`, `ModelContainer`, `ModelContext`), never CoreData
- Use `async/await` + structured concurrency, never completion handlers or Combine
- Use `swift-testing` (`@Test`, `#expect`) for new tests, not XCTest where avoidable
- Minimum deployment target is `17.0` — no `if #available` guards needed

What to never generate:
```swift
// ❌ Old patterns — never generate these
class ViewModel: ObservableObject {
    @Published var items: [Item] = []
}
DispatchQueue.main.async { ... }
URLSession.shared.dataTask(with: url) { data, _, _ in ... }
```

What to always generate:
```swift
// ✅ Modern patterns — always use these
@Observable class ViewModel {
    var items: [Item] = []
}
await MainActor.run { ... }
let (data, _) = try await URLSession.shared.data(from: url)
```

---

## Skill: ViewModel Pattern

**Applies to:** `write_feature_views`

Every feature gets a paired `View` + `ViewModel`. The ViewModel is always an `@Observable` class. The View owns an instance of it via `@State`.

```swift
// ✅ Correct pairing
struct HabitsListView: View {
    @State private var viewModel = HabitsViewModel()

    var body: some View {
        Group {
            if viewModel.isLoading {
                ProgressView()
            } else if let error = viewModel.error {
                ContentUnavailableView(error.localizedDescription, systemImage: "xmark.circle")
            } else {
                List(viewModel.habits) { habit in
                    HabitRow(habit: habit)
                }
            }
        }
        .task { await viewModel.loadHabits() }
    }
}

@Observable
class HabitsViewModel {
    var habits: [Habit] = []
    var isLoading = false
    var error: Error?

    func loadHabits() async {
        isLoading = true
        defer { isLoading = false }
        do {
            habits = try await APIClient.shared
                .from("habits")
                .select()
                .order("created_at", ascending: false)
                .execute()
                .value
        } catch {
            self.error = error
        }
    }
}
```

Rules:
- `isLoading` and `error` are always present on ViewModels that make async calls
- Loading state is shown with `ProgressView()`, never with empty state that silently waits
- Errors are shown with `ContentUnavailableView`, never silently swallowed
- `.task` modifier for data loading on appear, not `.onAppear`
- No logic in Views — Views bind to ViewModel properties only

---

## Skill: No Mocks

**Applies to:** all generated ViewModels

The single most important rule: **never generate mocked data**. All API calls use real clients.

```swift
// ❌ Never generate this
func loadHabits() async {
    // TODO: replace with real API
    habits = [
        Habit(title: "Exercise", emoji: "🏃"),
        Habit(title: "Read", emoji: "📚")
    ]
}

// ✅ Always generate this
func loadHabits() async {
    isLoading = true
    defer { isLoading = false }
    do {
        habits = try await APIClient.shared.from("habits").select().execute().value
    } catch {
        self.error = error
    }
}
```

If a real API isn't wired yet (e.g. Supabase credentials aren't set), the generated code should still call the real client. It will fail at runtime with a clear error — which is better than silently returning mock data that hides integration bugs.

---

## Skill: Error Handling

**Applies to:** all async functions

Every `async` function that can throw must follow this pattern:

```swift
func doSomething() async {
    isLoading = true
    defer { isLoading = false }
    do {
        result = try await someClient.fetch()
    } catch {
        self.error = error   // always surface, never swallow
    }
}
```

Rules:
- `defer { isLoading = false }` always paired with `isLoading = true` — prevents stuck loading states on error
- `catch` block always assigns to `self.error` — never uses `print(error)` only
- `throws` functions in models/services propagate up; only ViewModels catch at the boundary
- Never use `try?` to silently discard errors in production code

---

## Skill: SwiftData Models

**Applies to:** `write_models`

Models are `@Model` classes with Supabase sync metadata included from the start.

```swift
@Model
final class Habit {
    var id: UUID
    var title: String
    var emoji: String
    var targetDays: [Int]
    var remindAt: Date?
    var createdAt: Date
    var isArchived: Bool

    // Supabase sync metadata — always include
    var remoteId: String?
    var syncedAt: Date?
    var isDirty: Bool

    init(title: String, emoji: String) {
        self.id = UUID()
        self.title = title
        self.emoji = emoji
        self.targetDays = [1, 2, 3, 4, 5]
        self.createdAt = Date()
        self.isArchived = false
        self.isDirty = true   // new records need syncing
    }
}
```

Rules:
- Always `final class`, never `struct` (SwiftData requirement)
- Always include `remoteId`, `syncedAt`, `isDirty` for offline-first sync readiness
- `isDirty = true` in `init` — new local records are immediately marked for sync
- No `@Relationship` unless explicitly requested — add later to avoid migration complexity

---

## Skill: Network Layer

**Applies to:** `write_network_layer`

`APIClient` is a thin wrapper around the Supabase Swift SDK. It reads credentials from `Config.swift`, not from hardcoded strings.

```swift
// APIClient.swift
import Supabase

final class APIClient {
    static let shared = APIClient()

    let supabase: SupabaseClient

    private init() {
        supabase = SupabaseClient(
            supabaseURL: URL(string: Config.supabaseURL)!,
            supabaseKey: Config.supabaseAnonKey
        )
    }

    // Convenience passthrough so callers write APIClient.shared.from(...)
    func from(_ table: String) -> PostgrestQueryBuilder {
        supabase.database.from(table)
    }
}

// Config.swift — values come from project_state.json at generation time
enum Config {
    static let supabaseURL     = "https://YOUR_REF.supabase.co"
    static let supabaseAnonKey = "eyJ..."
    static let revenueCatKey   = "appl_..."
}
```

Rules:
- `APIClient.shared` is the only singleton — no other global state
- `Config` values are hardcoded strings generated from `project_state.json` — not read from `Bundle` or `Info.plist` (simpler for MVP)
- `AuthManager` is separate from `APIClient` — auth state and data queries are distinct concerns

---

## Skill: Onboarding → Real Data Bridge

**Applies to:** `write_feature_views` when "onboarding" is a requested feature

Onboarding answers are not discarded. They are persisted to Supabase and used to seed initial content.

```swift
func completeOnboarding(answers: OnboardingAnswers) async throws {
    // 1. Upsert to Supabase user_profiles
    try await APIClient.shared
        .from("user_profiles")
        .upsert(answers.toProfile())
        .execute()

    // 2. Seed initial habits based on answers
    let seeded = HabitSeeder.habits(for: answers)
    try await APIClient.shared
        .from("habits")
        .insert(seeded)
        .execute()

    // 3. Mark onboarding complete locally
    UserDefaults.standard.set(true, forKey: "onboardingComplete")
}
```

Rules:
- `UserDefaults` is only used for simple boolean/string flags like `onboardingComplete` — not for structured data
- Structured personalization data always goes to Supabase
- `HabitSeeder` is a pure function (no side effects) — takes answers, returns array of `NewHabit` structs

---

## Skill: Paywall / RevenueCat

**Applies to:** `write_feature_views` when "paywall" is a requested feature

`PaywallViewModel` uses real `Purchases.shared` calls, not mock entitlements.

```swift
@Observable
class PaywallViewModel {
    var offerings: Offerings?
    var customerInfo: CustomerInfo?
    var isPurchasing = false
    var error: Error?

    func loadOfferings() async {
        do {
            async let offerings = Purchases.shared.offerings()
            async let info = Purchases.shared.customerInfo()
            (self.offerings, self.customerInfo) = try await (offerings, info)
        } catch {
            self.error = error
        }
    }

    func purchase(_ package: Package) async {
        isPurchasing = true
        defer { isPurchasing = false }
        do {
            let result = try await Purchases.shared.purchase(package: package)
            customerInfo = result.customerInfo
        } catch {
            self.error = error
        }
    }

    var isPro: Bool {
        customerInfo?.entitlements["pro"]?.isActive == true
    }
}
```

Rules:
- Entitlement identifier `"pro"` is the default — override via `project_state.json` `revenuecat.entitlements`
- `isPurchasing` separate from `isLoading` — purchasing has distinct UI (disable button, show activity)
- `isPro` computed from live `customerInfo`, not cached in `UserDefaults`

---

## Skill: File Output Format

**Applies to:** all `code_writer` LLM calls

The LLM must return a JSON object where keys are relative file paths and values are complete file contents. No partial files. No placeholder comments.

```json
{
  "HabitForge/Models/Habit.swift": "import Foundation\nimport SwiftData\n\n@Model\nfinal class Habit {\n    ...\n}\n",
  "HabitForge/Models/UserProfile.swift": "import Foundation\nimport SwiftData\n\n@Model\nfinal class UserProfile {\n    ...\n}\n"
}
```

Rules enforced in system prompt:
- Response is raw JSON only — no markdown, no backticks, no explanation
- Every file is complete and compilable on its own (all imports present)
- File paths are relative to the project root, matching the structure in `TOOLS.md`
- No `// TODO:`, `// FIXME:`, or `// MOCK:` comments

---

## Adding New Skills

When a new generation pattern is needed (e.g. `write_widget_extension`, `write_watchos_target`):

1. Add a section to this file describing the pattern, with a positive example and rules
2. Add the new action to `src/tools/prompts.ts` — import the relevant skill text and include it in the system prompt for that action
3. Add the action to the Planner's system prompt in `src/agent/planner.ts` so it knows the action exists
4. Add a row to the `code_writer` actions table in `TOOLS.md`
