import Foundation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

enum FeedbackType: String, CaseIterable, Identifiable {
    case bug
    case feature
    case performance
    case general

    var id: String { rawValue }

    var label: String {
        switch self {
        case .bug: return "Bug Report"
        case .feature: return "Feature Request"
        case .performance: return "Performance Issue"
        case .general: return "General Feedback"
        }
    }

    var placeholder: String {
        switch self {
        case .bug: return "Describe what went wrong and what you expected to happen…"
        case .feature: return "Tell us what feature or workflow would help your edits…"
        case .performance: return "Describe the stutter, freeze, or slow export you noticed…"
        case .general: return "Share any thoughts about Clypra Mobile…"
        }
    }
}

struct SubmitFeedbackResult: Equatable {
    let id: String
    let createdAt: String
}

enum FeedbackService {
    static let endpoint = "https://clypra-worker-api.abdulkabirmusa.com/api/v1/feedback"
    static let minDescriptionLength = 5
    static let maxDescriptionLength = 5000

    static func submit(
        type: FeedbackType,
        description: String,
        stepsToReproduce: String?,
        contactEmail: String?,
        includeDiagnostics: Bool,
        projectCount: Int,
        engineStatus: String
    ) async throws -> SubmitFeedbackResult {
        let trimmed = description.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= minDescriptionLength else {
            throw NSError(
                domain: "ClypraFeedback",
                code: 400,
                userInfo: [NSLocalizedDescriptionKey: "Please enter at least 5 characters in the description."]
            )
        }
        guard let url = URL(string: endpoint) else {
            throw NSError(
                domain: "ClypraFeedback",
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "Invalid feedback endpoint URL."]
            )
        }

        var body: [String: Any] = [
            "type": type.rawValue,
            "description": trimmed,
            "includeDiagnostics": includeDiagnostics,
            "appVersion": AppUpdateManager.currentVersion,
            "osFamily": "iOS",
            "platform": "ios-native",
            "locale": Locale.current.identifier
        ]
        if let steps = stepsToReproduce?.trimmingCharacters(in: .whitespacesAndNewlines), !steps.isEmpty {
            body["stepsToReproduce"] = steps
        }
        if let email = contactEmail?.trimmingCharacters(in: .whitespacesAndNewlines), !email.isEmpty {
            body["contactEmail"] = email
        }
        if includeDiagnostics {
            let osVer = ProcessInfo.processInfo.operatingSystemVersionString
            #if canImport(UIKit)
            let model = await MainActor.run { UIDevice.current.model }
            #else
            let model = "iPhone"
            #endif
            body["diagnosticReport"] = [
                "client": "clypra-mobile-ios",
                "appVersion": AppUpdateManager.currentVersion,
                "deviceModel": model,
                "osVersion": osVer,
                "projectCount": projectCount,
                "engineStatus": DiagnosticsExporter.scrub(engineStatus)
            ]
        }

        var req = URLRequest(url: url, timeoutInterval: 15.0)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, resp) = try await URLSession.shared.data(for: req)
        let http = resp as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]

        guard (200..<300).contains(status) else {
            let serverMsg = json?["error"] as? String
            let fallback: String
            if status == 429 {
                fallback = "Too many feedback submissions. Please try again later."
            } else {
                fallback = "Feedback submission failed (HTTP \(status))."
            }
            throw NSError(
                domain: "ClypraFeedback",
                code: status,
                userInfo: [NSLocalizedDescriptionKey: serverMsg ?? fallback]
            )
        }

        let id = (json?["id"] as? String) ?? ""
        let createdAt = (json?["createdAt"] as? String) ?? ISO8601DateFormatter().string(from: Date())
        return SubmitFeedbackResult(id: id, createdAt: createdAt)
    }
}

struct FeedbackSheetView: View {
    @ObservedObject var store: PrototypeStore
    @Environment(\.dismiss) private var dismiss

    @State private var feedbackType: FeedbackType = .bug
    @State private var descriptionText: String = ""
    @State private var stepsToReproduce: String = ""
    @State private var contactEmail: String = ""
    @State private var includeDiagnostics: Bool = true
    @State private var isSubmitting: Bool = false
    @State private var errorMessage: String? = nil
    @State private var submittedResult: SubmitFeedbackResult? = nil

    private var trimmedLength: Int {
        descriptionText.trimmingCharacters(in: .whitespacesAndNewlines).count
    }

    private var canSubmit: Bool {
        trimmedLength >= FeedbackService.minDescriptionLength &&
            descriptionText.count <= FeedbackService.maxDescriptionLength &&
            !isSubmitting
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF1F5F9)

        VStack(spacing: 0) {
            SheetDragHandlePill(palette: p)

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Send Feedback")
                        .font(ClypraFont.sans(18, weight: .bold))
                        .foregroundColor(p.textPrimary)
                    Text("Help shape Clypra Mobile")
                        .font(ClypraFont.sans(11.5))
                        .foregroundColor(p.textMuted)
                }
                Spacer()
                Button { dismiss() } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 32, height: 32)
                        .background(isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 18)
            .padding(.bottom, 12)

            if let result = submittedResult {
                successView(result, p: p)
            } else {
                ScrollView(showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 14) {
                        // Type selector chips (matching desktop FeedbackTab types)
                        VStack(alignment: .leading, spacing: 7) {
                            Text("FEEDBACK TYPE")
                                .font(ClypraFont.sans(10, weight: .bold))
                                .tracking(0.8)
                                .foregroundColor(p.textMuted)
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 7), GridItem(.flexible(), spacing: 7)], spacing: 7) {
                                ForEach(FeedbackType.allCases) { type in
                                    let active = feedbackType == type
                                    Button {
                                        feedbackType = type
                                        store.haptic(0)
                                    } label: {
                                        Text(type.label)
                                            .font(ClypraFont.sans(12, weight: active ? .bold : .medium))
                                            .foregroundColor(active ? p.accentOnPrimary : p.textPrimary)
                                            .frame(maxWidth: .infinity)
                                            .frame(height: 36)
                                            .background(active ? p.accentPrimary : cardBg)
                                            .clipShape(RoundedRectangle(cornerRadius: 10))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        // Description
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("DESCRIPTION")
                                    .font(ClypraFont.sans(10, weight: .bold))
                                    .tracking(0.8)
                                    .foregroundColor(p.textMuted)
                                Spacer()
                                Text("\(descriptionText.count)/\(FeedbackService.maxDescriptionLength)")
                                    .font(ClypraFont.mono(10.5))
                                    .foregroundColor(trimmedLength > 0 && trimmedLength < FeedbackService.minDescriptionLength ? p.warning : p.textMuted)
                            }
                            ZStack(alignment: .topLeading) {
                                if descriptionText.isEmpty {
                                    Text(feedbackType.placeholder)
                                        .font(ClypraFont.sans(13))
                                        .foregroundColor(p.textMuted.opacity(0.7))
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 12)
                                }
                                TextEditor(text: $descriptionText)
                                    .font(ClypraFont.sans(13))
                                    .foregroundColor(p.textPrimary)
                                    .scrollContentBackground(.hidden)
                                    .padding(8)
                                    .frame(minHeight: 104, maxHeight: 150)
                                    .onChange(of: descriptionText) { _, next in
                                        if next.count > FeedbackService.maxDescriptionLength {
                                            descriptionText = String(next.prefix(FeedbackService.maxDescriptionLength))
                                        }
                                    }
                            }
                            .background(cardBg)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .strokeBorder(p.borderDefault.opacity(0.7), lineWidth: 0.75)
                            )
                            if trimmedLength > 0 && trimmedLength < FeedbackService.minDescriptionLength {
                                Text("Please enter at least 5 characters.")
                                    .font(ClypraFont.sans(11))
                                    .foregroundColor(p.warning)
                            }
                        }

                        // Conditional Steps to Reproduce
                        if feedbackType == .bug || feedbackType == .performance {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("STEPS TO REPRODUCE (OPTIONAL)")
                                    .font(ClypraFont.sans(10, weight: .bold))
                                    .tracking(0.8)
                                    .foregroundColor(p.textMuted)
                                TextField("1. Open editor  2. Tap export…", text: $stepsToReproduce, axis: .vertical)
                                    .font(ClypraFont.sans(13))
                                    .foregroundColor(p.textPrimary)
                                    .lineLimit(2...4)
                                    .padding(12)
                                    .background(cardBg)
                                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.borderDefault, lineWidth: 0.75))
                                    .clipShape(RoundedRectangle(cornerRadius: 12))
                            }
                        }

                        // Optional Email
                        VStack(alignment: .leading, spacing: 6) {
                            Text("CONTACT EMAIL (OPTIONAL)")
                                .font(ClypraFont.sans(10, weight: .bold))
                                .tracking(0.8)
                                .foregroundColor(p.textMuted)
                            ZStack(alignment: .leading) {
                                if contactEmail.isEmpty {
                                    Text(verbatim: "you@example.com")
                                        .font(ClypraFont.sans(13))
                                        .foregroundColor(p.textMuted.opacity(0.65))
                                }
                                TextField("", text: $contactEmail)
                                    .font(ClypraFont.sans(13))
                                    .foregroundColor(p.textPrimary)
                                    .tint(p.accentPrimary)
                                    #if canImport(UIKit)
                                    .keyboardType(.emailAddress)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    #endif
                            }
                            .padding(12)
                            .background(cardBg)
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.borderDefault, lineWidth: 0.75))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }

                        // Diagnostics Toggle
                        Toggle(isOn: $includeDiagnostics) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Include anonymous diagnostics")
                                    .font(ClypraFont.sans(13, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                Text("App version, OS, device model & engine status")
                                    .font(ClypraFont.sans(11))
                                    .foregroundColor(p.textMuted)
                            }
                        }
                        .tint(p.accentPrimary)
                        .padding(12)
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 12))

                        if let err = errorMessage {
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "exclamationmark.circle.fill")
                                    .foregroundColor(Color(hex: 0xEF4444))
                                    .font(.system(size: 14))
                                Text(err)
                                    .font(ClypraFont.sans(12))
                                    .foregroundColor(Color(hex: 0xEF4444))
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(11)
                            .background(Color(hex: 0xEF4444).opacity(0.12))
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                        }

                        Button {
                            submit()
                        } label: {
                            HStack(spacing: 8) {
                                if isSubmitting {
                                    ProgressView()
                                        .tint(p.accentOnPrimary)
                                        .scaleEffect(0.85)
                                } else {
                                    Image(systemName: "paperplane.fill")
                                        .font(.system(size: 13, weight: .semibold))
                                }
                                Text(isSubmitting ? "Sending…" : "Send Feedback")
                                    .font(ClypraFont.sans(14, weight: .bold))
                            }
                            .foregroundColor(p.accentOnPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 46)
                            .background(canSubmit ? p.accentPrimary : p.accentPrimary.opacity(0.45))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .disabled(!canSubmit)
                        .buttonStyle(.plain)
                        .padding(.top, 4)
                    }
                    .padding(.horizontal, 18)
                    .padding(.bottom, 24)
                }
            }
        }
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }

    private func successView(_ result: SubmitFeedbackResult, p: ClypraPalette) -> some View {
        VStack(spacing: 14) {
            Spacer()
            ZStack {
                Circle()
                    .fill(Color(hex: 0x22C55E).opacity(0.15))
                    .frame(width: 60, height: 60)
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 32))
                    .foregroundColor(Color(hex: 0x22C55E))
            }
            Text("Feedback Sent")
                .font(ClypraFont.sans(19, weight: .bold))
                .foregroundColor(p.textPrimary)
            Text("Thanks for helping improve Clypra Mobile. Our team reviews every submission.")
                .font(ClypraFont.sans(13))
                .foregroundColor(p.textMuted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 28)
            if !result.id.isEmpty {
                Text("Ref: \(result.id)")
                    .font(ClypraFont.mono(11.5))
                    .foregroundColor(p.textMuted)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
            }
            HStack(spacing: 10) {
                Button {
                    submittedResult = nil
                    descriptionText = ""
                    stepsToReproduce = ""
                    errorMessage = nil
                } label: {
                    Text("Send Another")
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                        .padding(.horizontal, 18).frame(height: 40)
                        .background(p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)

                Button { dismiss() } label: {
                    Text("Done")
                        .font(ClypraFont.sans(13, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 22).frame(height: 40)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 6)
            Spacer()
        }
        .padding(.bottom, 24)
    }

    private func submit() {
        guard canSubmit else { return }
        isSubmitting = true
        errorMessage = nil
        let type = feedbackType
        let desc = descriptionText
        let steps = stepsToReproduce
        let email = contactEmail
        let diag = includeDiagnostics
        let projCount = store.projects.count
        let engStatus = store.engineBridge.statusMessage
        Task {
            do {
                let res = try await FeedbackService.submit(
                    type: type,
                    description: desc,
                    stepsToReproduce: steps,
                    contactEmail: email,
                    includeDiagnostics: diag,
                    projectCount: projCount,
                    engineStatus: engStatus
                )
                await MainActor.run {
                    isSubmitting = false
                    submittedResult = res
                    store.haptic(1)
                }
            } catch {
                await MainActor.run {
                    isSubmitting = false
                    errorMessage = error.localizedDescription
                }
            }
        }
    }
}
