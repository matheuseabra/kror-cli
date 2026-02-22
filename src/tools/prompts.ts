import { ProjectState } from "../types.js";

type PromptFn = (state: ProjectState, params?: Record<string, unknown>) => string;

export const CODE_PROMPTS: Record<string, PromptFn> = {
  write_app_entry: (state) => `
Generate the SwiftUI app entry point for "${state.app_name}".
Target: iOS 16+ / Swift 5.8. Do NOT use any iOS 17+ APIs.

Requirements:
- @main struct ${state.app_name}App: App
- WindowGroup containing the root navigation view
- Do NOT use SwiftData or ModelContainer (iOS 17+ only)
- RevenueCat SDK configured: Purchases.configure(withAPIKey: Config.revenueCatKey)
- Import RevenueCat (do NOT import SwiftData)
- Features to handle in navigation: ${state.features_requested.join(", ")}
- Check UserDefaults "onboardingComplete" to decide root view

Return format:
BEGIN_FILE:${state.app_name}/${state.app_name}App.swift
<full file content here>
END_FILE
`,

  write_config: (state) => `
Generate Config.swift for "${state.app_name}".

Values:
- supabaseURL = "${state.supabase.url}"
- supabaseAnonKey = "${state.supabase.anon_key}"
- revenueCatKey = "${state.revenuecat.api_key}"

Requirements:
- enum Config with static let constants
- No dynamic reading from Bundle or Info.plist
- Add a comment above supabaseURL: "// Local dev: http://127.0.0.1:54321 — Change to your production Supabase URL for release"

Return format:
BEGIN_FILE:${state.app_name}/Configuration/Config.swift
<full file content here>
END_FILE
`,

  write_models: (state) => `
Generate Codable model structs for "${state.app_name}".
Target: iOS 16+ / Swift 5.8. Do NOT use SwiftData or @Model (iOS 17+ only).
App features: ${state.features_requested.join(", ")}

Requirements per model:
- struct conforming to Codable and Identifiable
- All fields typed appropriately (no Any, no untyped JSON)
- Include remoteId: String?, syncedAt: Date?, isDirty: Bool on every model
- isDirty = true in init (new records need syncing)
- import Foundation only (no SwiftData)

Infer the appropriate models from the app name and features. For a habit tracker, you'd need Habit and UserProfile at minimum.

Return format (one file per model):
BEGIN_FILE:${state.app_name}/Models/ModelName.swift
<full file content>
END_FILE
`,

  write_network_layer: (state) => `
Generate the network layer for "${state.app_name}".
Target: iOS 16+ / Swift 5.8. Do NOT use @Observable (iOS 17+ only).

Requirements for APIClient.swift:
- import Supabase
- final class APIClient with static let shared singleton
- SupabaseClient initialized from Config.supabaseURL + Config.supabaseAnonKey
- func from(_ table: String) -> PostgrestQueryBuilder convenience passthrough

Requirements for AuthManager.swift:
- import Supabase, Combine
- class AuthManager: ObservableObject with static let shared singleton
- @Published var currentUser: User?
- userId: UUID? convenience accessor
- func signInWithApple() async throws (wired to Supabase Apple OAuth)
- func signOut() async throws

Return format (two files):
BEGIN_FILE:${state.app_name}/Core/Network/APIClient.swift
<full APIClient content>
END_FILE

BEGIN_FILE:${state.app_name}/Core/Auth/AuthManager.swift
<full AuthManager content>
END_FILE
`,

  write_feature_views: (state, params) => {
    const feature = (params?.feature as string) || "unknown";
    const featurePrompts: Record<string, string> = {
      onboarding: `
Generate Onboarding feature for "${state.app_name}".
Target: iOS 16+ / Swift 5.8. Do NOT use @Observable or SwiftData (iOS 17+ only).

OnboardingView.swift:
- Multi-step form with TabView
- Collect user answers (goals, preferences)
- Completion button that calls viewModel.completeOnboarding()
- Modern SwiftUI design with SF Symbols
- Use @StateObject for the ViewModel
- Include a PreviewProvider at the bottom (NOT #Preview — iOS 17+)

OnboardingViewModel.swift:
- class conforming to ObservableObject
- @Published var currentStep, var answers, var isLoading, var error
- func completeOnboarding() async:
  1. Upsert to Supabase user_profiles
  2. Seed initial habits based on answers using HabitSeeder
  3. Set UserDefaults "onboardingComplete" = true
- Uses APIClient.shared for all Supabase calls
`,
      habits_list: `
Generate Habits List feature for "${state.app_name}".
Target: iOS 16+ / Swift 5.8. Do NOT use @Observable, SwiftData, or ContentUnavailableView (iOS 17+ only).

HabitsListView.swift:
- List of habit rows with swipe actions (archive)
- Add habit button (sheet or navigation)
- Loading state with ProgressView
- Error state with a custom VStack error view (NOT ContentUnavailableView — that is iOS 17+)
- .task modifier for data loading
- Use @StateObject for the ViewModel
- Include a PreviewProvider at the bottom (NOT #Preview — iOS 17+)

HabitsListViewModel.swift:
- class conforming to ObservableObject
- @Published var habits: [Habit] = [], var isLoading, var error
- func loadHabits() async — fetches from Supabase habits table
- func createHabit(title: String, emoji: String) async
- func archiveHabit(_ habit: Habit) async
- All functions use APIClient.shared, real async calls, do/catch with self.error
`,
      paywall: `
Generate Paywall feature for "${state.app_name}".
Target: iOS 16+ / Swift 5.8. Do NOT use @Observable (iOS 17+ only).

PaywallView.swift:
- Display offering cards from RevenueCat
- Purchase button per package
- Restore purchases link
- Loading and purchasing states
- Close/dismiss button
- Use @StateObject for the ViewModel
- Include a PreviewProvider at the bottom (NOT #Preview — iOS 17+)

PaywallViewModel.swift:
- class conforming to ObservableObject
- @Published var offerings: Offerings?
- @Published var customerInfo: CustomerInfo?
- @Published var isPurchasing = false
- @Published var error: Error?
- func loadOfferings() async — uses Purchases.shared
- func purchase(_ package: Package) async
- func restorePurchases() async
- var isPro: Bool — computed from customerInfo?.entitlements["pro"]?.isActive
- Import RevenueCat
`,
    };

    const specificPrompt =
      featurePrompts[feature] ||
      `
Generate the "${feature}" feature for "${state.app_name}".
Target: iOS 16+ / Swift 5.8. Do NOT use @Observable, SwiftData, or ContentUnavailableView (iOS 17+ only).

Create a View + ViewModel pair:
- <Feature>View.swift with proper loading/error states
- <Feature>ViewModel.swift as a class conforming to ObservableObject with @Published properties
- Use @StateObject in the View to own the ViewModel
- Use APIClient.shared for data operations
- Follow the standard ViewModel pattern with isLoading, error, .task modifier
- Include a PreviewProvider at the bottom of the View file (NOT #Preview — iOS 17+)
`;

    return `${specificPrompt}

Return format (two files):
BEGIN_FILE:${state.app_name}/Features/${capitalize(feature)}/${capitalize(feature)}View.swift
<full View content>
END_FILE

BEGIN_FILE:${state.app_name}/Features/${capitalize(feature)}/${capitalize(feature)}ViewModel.swift
<full ViewModel content>
END_FILE
`;
  },

  patch_file: (_state, params) => {
    const file = (params?.file as string) || "";
    const errors = (params?.errors as string[]) || [];
    const currentContent = (params?.current_content as string) || "";

    return `
Fix the following Swift file that has build errors.

File: ${file}
Current content:
\`\`\`swift
${currentContent}
\`\`\`

Build errors:
${errors.join("\n")}

Return the COMPLETE corrected file. Do not return a diff — return the full file content.

Return format:
BEGIN_FILE:${file}
<corrected file content>
END_FILE
`;
  },
};

function capitalize(s: string): string {
  return s
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}
