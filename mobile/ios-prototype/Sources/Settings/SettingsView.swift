import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct SettingsView: View {
    @ObservedObject var store: PrototypeStore
    @ObservedObject private var updateMgr = AppUpdateManager.shared
    @ObservedObject private var proxyMgr = ProxyManager.shared
    @State private var testBtnCenter: CGPoint = .zero
    @State private var searchBtnCenter: CGPoint = .zero
    @State private var storageSnapshot = RealStorageSnapshot(draftsAndMediaBytes: 0, exportsBytes: 0, cacheBytes: 0, cacheFileCount: 0, proxyBytes: 0)
    @State private var scrollOffset: CGFloat = 0
    @State private var showFeedbackSheet: Bool = false
    @State private var showClearExportsConfirm: Bool = false

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceCard : Color.white
        let hairline = isDark ? Color.white.opacity(0.065) : p.borderDefault
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let showStickyBar = scrollOffset > 20

        let realMetrics = computeRealStorageMetrics(
            draftsAndMediaBytes: storageSnapshot.draftsAndMediaBytes,
            cacheBytes: storageSnapshot.cacheBytes,
            proxyBytes: storageSnapshot.proxyBytes,
            exportsBytes: storageSnapshot.exportsBytes
        )
        let draftFraction = realMetrics.draftFraction
        let cacheFraction = realMetrics.cacheFraction
        let proxyFraction = realMetrics.proxyFraction
        let exportsFraction = realMetrics.exportsFraction
        let cachedCount = storageSnapshot.cacheFileCount
        let canClearCache = storageSnapshot.cacheBytes > 0 || store.catalogRepo.cachedCount > 0
        let canClearProxies = storageSnapshot.proxyBytes > 0
        let canClearExports = storageSnapshot.exportsBytes > 0

        ZStack(alignment: .top) {
            let settingsScrollBase = ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 18) {
                    Spacer().frame(height: 46)

                    // 1. Studio Workspace Hero Card
                    VStack(spacing: 0) {
                        HStack(spacing: 12) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 12)
                                    .fill(LinearGradient(colors: [Color(hex: 0x151C24), Color(hex: 0x0B0E12)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                    .frame(width: 44, height: 44)
                                ClypraBrandMarkView(tint: p.accentPrimary, height: 18)
                            }
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 7) {
                                    Text("Clypra Studio")
                                        .font(ClypraFont.sans(15.5, weight: .bold))
                                        .foregroundColor(p.textPrimary)
                                    HStack(spacing: 4) {
                                        Circle()
                                            .fill(store.scenario.isOnline ? Color(hex: 0x22C55E) : p.warning)
                                            .frame(width: 5, height: 5)
                                        Text(store.scenario.isOnline ? "Online" : "Offline")
                                            .font(ClypraFont.sans(10, weight: .semibold))
                                            .foregroundColor(store.scenario.isOnline ? Color(hex: 0x22C55E) : p.warning)
                                    }
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background((store.scenario.isOnline ? Color(hex: 0x22C55E) : p.warning).opacity(0.14))
                                    .clipShape(RoundedRectangle(cornerRadius: 6))
                                }
                                Text("\(store.projects.count) drafts · \(cachedCount) cached · \(store.defaultAspect) · \(store.defaultFps) fps")
                                    .font(ClypraFont.sans(11.5))
                                    .foregroundColor(p.textMuted)
                                    .lineLimit(1)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 16).padding(.vertical, 14)

                        Rectangle().fill(hairline).frame(height: 0.5).padding(.horizontal, 16)

                        Button { store.activeSheet = .sendToDesktop } label: {
                            HStack(spacing: 12) {
                                iconTile(.launchPhoneTransfer, tint: p.accentPrimary)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("Send & Pair with Desktop")
                                        .font(ClypraFont.sans(13.5, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                    Text("Continue timeline edits on Mac or Windows")
                                        .font(ClypraFont.sans(11))
                                        .foregroundColor(p.textMuted)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundColor(p.textMuted)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)
                        }
                        .buttonStyle(.plain)
                    }
                    .background(cardBg)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                    .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    .background(
                        GeometryReader { geo in
                            Color.clear.preference(
                                key: ScrollOffsetPreferenceKey.self,
                                value: max(0, -geo.frame(in: .named("settingsScroll")).minY)
                            )
                        }
                    )

                    // 2. APPEARANCE
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("APPEARANCE", p)
                        VStack(spacing: 0) {
                            HStack(spacing: 10) {
                                themePreviewTile(title: "Dark", isPreviewDark: true, selected: store.darkTheme, p: p) {
                                    store.toggleTheme(targetDark: true, origin: testBtnCenter)
                                }
                                themePreviewTile(title: "Light", isPreviewDark: false, selected: !store.darkTheme, p: p) {
                                    store.toggleTheme(targetDark: false, origin: testBtnCenter)
                                }
                            }
                            .padding(.horizontal, 14).padding(.vertical, 14)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            VStack(alignment: .leading, spacing: 10) {
                                HStack(spacing: 12) {
                                    iconTile(isDark ? .themeDark : .themeLight, tint: p.accentPrimary)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text("Theme Transition")
                                            .font(ClypraFont.sans(14, weight: .semibold))
                                            .foregroundColor(p.textPrimary)
                                        Text(store.themeTransitionStyle == .random && store.lastPlayedThemeTransition != nil
                                             ? "Last: \(store.lastPlayedThemeTransition!.displayName)"
                                             : store.themeTransitionStyle.description)
                                            .font(ClypraFont.sans(11))
                                            .foregroundColor(p.textMuted)
                                            .lineLimit(2)
                                    }
                                    Spacer()
                                    Button { store.toggleTheme(origin: testBtnCenter) } label: {
                                        Text("Preview")
                                            .font(ClypraFont.sans(11.5, weight: .semibold))
                                            .foregroundColor(p.accentOnPrimary)
                                            .padding(.horizontal, 12).frame(height: 30)
                                            .background(p.accentPrimary)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                    .background(GeometryReader { geo in
                                        Color.clear.onAppear { let f = geo.frame(in: .global); testBtnCenter = CGPoint(x: f.midX, y: f.midY) }
                                    })
                                }
                                LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                                    ForEach(ThemeTransitionStyle.allCases) { style in
                                        let active = store.themeTransitionStyle == style
                                        Button {
                                            store.themeTransitionStyle = style
                                            store.toggleTheme(origin: testBtnCenter)
                                        } label: {
                                            Text(style.shortLabel)
                                                .font(ClypraFont.sans(11.5, weight: active ? .semibold : .medium))
                                                .foregroundColor(active ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                                .frame(maxWidth: .infinity).frame(height: 32)
                                                .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            HStack(spacing: 12) {
                                iconTile(.play, tint: Color(hex: 0x38BDF8))
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("Launch Splash")
                                        .font(ClypraFont.sans(14, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                    Text("Cinema Frame Splice")
                                        .font(ClypraFont.sans(11))
                                        .foregroundColor(p.textMuted)
                                }
                                Spacer()
                                Button { store.splashReplayTrigger += 1 } label: {
                                    Text("Replay")
                                        .font(ClypraFont.sans(11.5, weight: .semibold))
                                        .foregroundColor(p.accentPrimary)
                                        .padding(.horizontal, 12).frame(height: 30)
                                        .background(p.surfaceRaised)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 11)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            groupedToggleRow(.layers, tint: Color(hex: 0xA78BFA), title: "Reduce Motion", sub: "Replace springs with calm fades", isOn: $store.scenario.reduceMotion, p: p)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    // 3. EDITING & PLAYBACK
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("EDITING & PLAYBACK", p)
                        VStack(spacing: 0) {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Default Aspect Ratio")
                                    .font(ClypraFont.sans(14, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                HStack(spacing: 6) {
                                    ForEach([
                                        ("9:16", ClypraIconName.ratioVertical),
                                        ("4:5", ClypraIconName.ratioVertical),
                                        ("16:9", ClypraIconName.ratioWidescreen),
                                        ("1:1", ClypraIconName.ratioSquare),
                                        ("21:9", ClypraIconName.ratioUltrawide)
                                    ], id: \.0) { ratio, icon in
                                        let sel = store.defaultAspect == ratio
                                        Button { store.defaultAspect = ratio } label: {
                                            VStack(spacing: 2) {
                                                ClypraIcon(name: icon, size: 14)
                                                    .foregroundColor(sel ? p.accentPrimary : p.textMuted)
                                                Text(ratio)
                                                    .font(ClypraFont.sans(11, weight: sel ? .semibold : .medium))
                                                    .foregroundColor(sel ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                            }
                                            .frame(maxWidth: .infinity).frame(height: 42)
                                            .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            VStack(alignment: .leading, spacing: 8) {
                                Text("Default Frame Rate")
                                    .font(ClypraFont.sans(14, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                HStack(spacing: 6) {
                                    ForEach([24, 30, 60], id: \.self) { fps in
                                        let sel = store.defaultFps == fps
                                        Button { store.defaultFps = fps } label: {
                                            Text("\(fps) fps")
                                                .font(ClypraFont.sans(12, weight: sel ? .semibold : .medium))
                                                .foregroundColor(sel ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                                .frame(maxWidth: .infinity).frame(height: 34)
                                                .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            VStack(alignment: .leading, spacing: 8) {
                                Text("Preview Quality")
                                    .font(ClypraFont.sans(14, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                HStack(spacing: 6) {
                                    ForEach(["Full", "High", "Med", "Low"], id: \.self) { q in
                                        let sel = store.previewQuality == q
                                        Button { store.previewQuality = q } label: {
                                            Text(q)
                                                .font(ClypraFont.sans(11.5, weight: sel ? .semibold : .medium))
                                                .foregroundColor(sel ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                                .frame(maxWidth: .infinity).frame(height: 32)
                                                .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            groupedToggleRow(.video, tint: Color(hex: 0x34D399), title: "Proxy Editing", sub: "Auto-generate 540p HW proxies", isOn: $store.proxyEditingEnabled, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)
                            groupedToggleRow(.folder, tint: Color(hex: 0x60A5FA), title: "Auto-Save Drafts", sub: "Keep timeline recovery snapshots updated", isOn: $store.autoSaveEnabled, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)
                            groupedToggleRow(.scissors, tint: p.accentPrimary, title: "Magnetic Snap", sub: "Snap clips to playhead and adjacent edges", isOn: $store.scenario.magneticSnapEnabled, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)
                            groupedToggleRow(.settings, tint: Color(hex: 0xF59E0B), title: "Haptic Feedback", sub: "Subtle detent on snap, split, trim, and drop", isOn: $store.scenario.hapticsEnabled, p: p)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    // 4. NETWORK & STORAGE
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("NETWORK & STORAGE", p)
                        VStack(spacing: 0) {
                            groupedToggleRow(.launchTemplates, tint: Color(hex: 0x22C55E), title: "Online Mode", sub: "Fetch live captions, FX, and templates", isOn: $store.scenario.isOnline, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            VStack(alignment: .leading, spacing: 10) {
                                HStack {
                                    Text("Storage & Cache")
                                        .font(ClypraFont.sans(14, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                    Spacer()
                                    Text(formatStorageSize(storageSnapshot.totalBytes))
                                        .font(ClypraFont.mono(11.5))
                                        .foregroundColor(p.textMuted)
                                }
                                GeometryReader { geo in
                                    let activeSegs = [draftFraction, cacheFraction, proxyFraction, exportsFraction].filter { $0 > 0 }.count
                                    let gapTotal = CGFloat(max(0, activeSegs - 1) * 2)
                                    let w = max(geo.size.width - gapTotal, 1)
                                    HStack(spacing: 2) {
                                        if draftFraction > 0 {
                                            Rectangle()
                                                .fill(p.accentPrimary)
                                                .frame(width: w * CGFloat(draftFraction))
                                        }
                                        if cacheFraction > 0 {
                                            Rectangle()
                                                .fill(Color(hex: 0x34D399))
                                                .frame(width: w * CGFloat(cacheFraction))
                                        }
                                        if proxyFraction > 0 {
                                            Rectangle()
                                                .fill(Color(hex: 0xF59E0B))
                                                .frame(width: w * CGFloat(proxyFraction))
                                        }
                                        if exportsFraction > 0 {
                                            Rectangle()
                                                .fill(Color(hex: 0x38BDF8))
                                                .frame(width: w * CGFloat(exportsFraction))
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .frame(height: 7)
                                .background(p.surfaceRaised)
                                .clipShape(Capsule())

                                VStack(alignment: .leading, spacing: 5) {
                                    HStack(spacing: 12) {
                                        legendDot(p.accentPrimary, "Media (\(formatStorageSize(storageSnapshot.draftsAndMediaBytes)))", p)
                                        legendDot(Color(hex: 0x34D399), "Cache (\(formatStorageSize(storageSnapshot.cacheBytes)))", p)
                                    }
                                    if storageSnapshot.proxyBytes > 0 || storageSnapshot.exportsBytes > 0 {
                                        HStack(spacing: 12) {
                                            if storageSnapshot.proxyBytes > 0 {
                                                legendDot(Color(hex: 0xF59E0B), "Proxies (\(formatStorageSize(storageSnapshot.proxyBytes)))", p)
                                            }
                                            if storageSnapshot.exportsBytes > 0 {
                                                legendDot(Color(hex: 0x38BDF8), "Exports (\(formatStorageSize(storageSnapshot.exportsBytes)))", p)
                                            }
                                        }
                                    }
                                }

                                HStack(spacing: 8) {
                                    Button {
                                        _ = store.catalogRepo.clearCache()
                                        let result = UnifiedMobileCache.clearRegenerableCaches(includeProxies: false)
                                        storageSnapshot = UnifiedMobileCache.scan()
                                        store.showToast("Cleared cache · \(formatStorageSize(result.freedBytes))")
                                    } label: {
                                        Text("Clear Cache")
                                            .font(ClypraFont.sans(11, weight: .semibold))
                                            .foregroundColor(canClearCache ? p.textPrimary : p.textMuted)
                                            .frame(maxWidth: .infinity).frame(height: 30)
                                            .background(p.surfaceRaised)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                    .disabled(!canClearCache)
                                    .buttonStyle(.plain)

                                    Button {
                                        let result = UnifiedMobileCache.clearProxies()
                                        proxyMgr.clearAll()
                                        storageSnapshot = UnifiedMobileCache.scan()
                                        store.showToast("Cleared proxies · \(formatStorageSize(result.freedBytes))")
                                    } label: {
                                        Text("Clear Proxies")
                                            .font(ClypraFont.sans(11, weight: .semibold))
                                            .foregroundColor(canClearProxies ? p.textPrimary : p.textMuted)
                                            .frame(maxWidth: .infinity).frame(height: 30)
                                            .background(p.surfaceRaised)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                    .disabled(!canClearProxies)
                                    .buttonStyle(.plain)

                                    Button {
                                        showClearExportsConfirm = true
                                    } label: {
                                        Text("Clear Exports")
                                            .font(ClypraFont.sans(11, weight: .semibold))
                                            .foregroundColor(canClearExports ? p.textPrimary : p.textMuted)
                                            .frame(maxWidth: .infinity).frame(height: 30)
                                            .background(p.surfaceRaised)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                    .disabled(!canClearExports)
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 14)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    // 5. ABOUT & DIAGNOSTICS
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("ABOUT", p)
                        VStack(spacing: 0) {
                            HStack(spacing: 12) {
                                ZStack {
                                    RoundedRectangle(cornerRadius: 8).fill(p.surfaceRaised).frame(width: 30, height: 30)
                                    ClypraBrandMarkView(tint: p.textPrimary, height: 12)
                                }
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("Clypra Mobile").font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                                    Text(store.engineBridge.isEngineReady ? "Ready" : "Starting…").font(ClypraFont.sans(11)).foregroundColor(store.engineBridge.isEngineReady ? Color(hex: 0x22C55E) : p.textMuted)
                                }
                                Spacer()
                                Text("v\(AppUpdateManager.currentVersion)").font(ClypraFont.mono(11.5)).foregroundColor(p.textMuted)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)
                            .contentShape(Rectangle())
                            .onTapGesture { store.showToast("Clypra Mobile v\(AppUpdateManager.currentVersion)") }

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            Button {
                                if updateMgr.status == .available {
                                    updateMgr.openUpdate()
                                } else if updateMgr.status != .checking {
                                    updateMgr.check(silent: false)
                                }
                            } label: {
                                let subText: String = {
                                    switch updateMgr.status {
                                    case .checking: return "Checking for updates…"
                                    case .available: return "v\(updateMgr.updateInfo?.version ?? "") available — tap to update"
                                    case .upToDate: return "You're up to date"
                                    case .error(let msg): return msg
                                    case .idle: return "Check for new mobile releases"
                                    }
                                }()
                                HStack(spacing: 12) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 8)
                                            .fill(updateMgr.status == .available ? p.accentPrimary.opacity(0.14) : p.surfaceRaised)
                                            .frame(width: 30, height: 30)
                                        Image(systemName: "arrow.down.circle.fill")
                                            .font(.system(size: 14))
                                            .foregroundColor(updateMgr.status == .available ? p.accentPrimary : p.textMuted)
                                    }
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(updateMgr.status == .available ? "Install Update" : "App Updates")
                                            .font(ClypraFont.sans(14, weight: .semibold))
                                            .foregroundColor(p.textPrimary)
                                        Text(subText)
                                            .font(ClypraFont.sans(11))
                                            .foregroundColor(updateMgr.status == .available ? p.accentPrimary : p.textMuted)
                                    }
                                    Spacer()
                                    if updateMgr.status == .available {
                                        Text("Update")
                                            .font(ClypraFont.sans(11, weight: .bold))
                                            .foregroundColor(p.accentPrimary)
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 4)
                                            .background(p.accentPrimary.opacity(0.16))
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                    } else {
                                        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundColor(p.textMuted)
                                    }
                                }
                                .padding(.horizontal, 16).padding(.vertical, 12)
                            }
                            .buttonStyle(.plain)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            Button {
                                let report = DiagnosticsExporter.buildReport(
                                    appVersion: AppUpdateManager.currentVersion,
                                    platformLabel: "iOS \(UIDevice.current.systemVersion)",
                                    deviceLabel: UIDevice.current.model,
                                    projectCount: store.projects.count,
                                    storageTotalLabel: formatStorageSize(storageSnapshot.totalBytes),
                                    cacheLabel: formatStorageSize(storageSnapshot.cacheBytes),
                                    proxiesLabel: formatStorageSize(storageSnapshot.proxyBytes),
                                    exportsLabel: formatStorageSize(storageSnapshot.exportsBytes),
                                    magneticSnap: store.scenario.magneticSnapEnabled,
                                    proxyEditing: store.proxyEditingEnabled,
                                    autoSave: store.autoSaveEnabled,
                                    isOnline: store.scenario.isOnline
                                )
                                UIPasteboard.general.string = report
                                store.showToast("Copied redacted diagnostics")
                            } label: {
                                HStack(spacing: 12) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 8).fill(p.surfaceRaised).frame(width: 30, height: 30)
                                        Image(systemName: "doc.text.magnifyingglass").font(.system(size: 13.5)).foregroundColor(p.textMuted)
                                    }
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text("Copy Diagnostics").font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                                        Text("Local redacted snapshot · zero tracking").font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundColor(p.textMuted)
                                }
                                .padding(.horizontal, 16).padding(.vertical, 12)
                            }
                            .buttonStyle(.plain)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            Button { showFeedbackSheet = true } label: {
                                HStack(spacing: 12) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 8).fill(p.accentPrimary.opacity(0.14)).frame(width: 30, height: 30)
                                        Image(systemName: "bubble.left.and.text.bubble.right.fill").font(.system(size: 13.5)).foregroundColor(p.accentPrimary)
                                    }
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text("Send Feedback").font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                                        Text("Report a bug, request a feature, or share thoughts").font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundColor(p.textMuted)
                                }
                                .padding(.horizontal, 16).padding(.vertical, 12)
                            }
                            .buttonStyle(.plain)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    Spacer().frame(height: 100)
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
            }

            if #available(iOS 18.0, *) {
                settingsScrollBase
                    .onScrollGeometryChange(for: CGFloat.self) { geo in
                        max(0, geo.contentOffset.y + geo.contentInsets.top)
                    } action: { _, newVal in
                        scrollOffset = newVal
                    }
            } else {
                settingsScrollBase
                    .coordinateSpace(name: "settingsScroll")
                    .onPreferenceChange(ScrollOffsetPreferenceKey.self) { val in
                        scrollOffset = max(0, val)
                    }
            }

            // Solid-opaque sticky header
            VStack(spacing: 0) {
                HStack {
                    Text("Settings")
                        .font(ClypraFont.sans(22, weight: .bold))
                        .tracking(-0.5)
                        .foregroundColor(p.textPrimary)
                    Spacer()
                    Button { store.openSpotlight(origin: searchBtnCenter) } label: {
                        ClypraIcon(name: .search, size: 18)
                            .foregroundColor(p.textPrimary)
                            .frame(width: 36, height: 36)
                            .background(glassBg)
                            .clipShape(Circle())
                    }
                    .background(GeometryReader { geo in
                        Color.clear.onAppear { let f = geo.frame(in: .global); searchBtnCenter = CGPoint(x: f.midX, y: f.midY) }
                    })
                }
                .padding(.horizontal, 16)
                .frame(height: 52)
                if showStickyBar {
                    Rectangle().fill(hairline).frame(height: 0.5)
                }
            }
            .background(
                (showStickyBar ? p.bgCanvas : Color.clear)
                    .ignoresSafeArea(edges: .top)
            )
        }
        .background(p.bgCanvas.ignoresSafeArea())
        .onAppear {
            Task.detached(priority: .utility) {
                let snap = UnifiedMobileCache.scan()
                await MainActor.run { storageSnapshot = snap }
            }
        }
        .onChange(of: "\(store.projects.count)-\(store.proxyEditingEnabled)") { _, _ in
            Task.detached(priority: .utility) {
                let snap = UnifiedMobileCache.scan()
                await MainActor.run { storageSnapshot = snap }
            }
        }
        .sheet(isPresented: $showFeedbackSheet) {
            FeedbackSheetView(store: store)
        }
        .alert("Clear internal exports?", isPresented: $showClearExportsConfirm) {
            Button("Clear Exports", role: .destructive) {
                let result = UnifiedMobileCache.clearExports()
                storageSnapshot = UnifiedMobileCache.scan()
                store.showToast("Cleared exports · \(formatStorageSize(result.freedBytes))")
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Frees \(formatStorageSize(storageSnapshot.exportsBytes)) inside Clypra. Videos already saved to Photos › Clypra stay untouched.")
        }
    }

    private func sectionLabel(_ text: String, _ p: ClypraPalette) -> some View {
        Text(text)
            .font(ClypraFont.sans(10.5, weight: .semibold))
            .tracking(0.9)
            .foregroundColor(p.textMuted)
            .padding(.leading, 6)
    }

    private func iconTile(_ name: ClypraIconName, tint: Color) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8)
                .fill(tint.opacity(0.14))
                .frame(width: 30, height: 30)
            ClypraIcon(name: name, size: 16).foregroundColor(tint)
        }
    }

    private func legendDot(_ color: Color, _ label: String, _ p: ClypraPalette) -> some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(label).font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
        }
    }

    private func themePreviewTile(title: String, isPreviewDark: Bool, selected: Bool, p: ClypraPalette, action: @escaping () -> Void) -> some View {
        let canvasBg = isPreviewDark ? Color(hex: 0x0E1319) : Color(hex: 0xF3F6FA)
        let barBg = isPreviewDark ? Color(hex: 0x1A222C) : Color.white
        let trackMuted = isPreviewDark ? Color(hex: 0x283444) : Color(hex: 0xD9E2EC)

        return Button(action: action) {
            VStack(spacing: 5) {
                RoundedRectangle(cornerRadius: 5)
                    .fill(barBg)
                    .overlay(
                        HStack(spacing: 4) {
                            RoundedRectangle(cornerRadius: 2).fill(p.accentPrimary.opacity(0.75)).frame(width: 18, height: 6)
                            RoundedRectangle(cornerRadius: 2).fill(trackMuted).frame(width: 12, height: 6)
                            Spacer()
                        }
                        .padding(.leading, 6)
                    )
                HStack(spacing: 3) {
                    RoundedRectangle(cornerRadius: 2).fill(p.accentPrimary.opacity(0.65)).frame(height: 7)
                    RoundedRectangle(cornerRadius: 2).fill(trackMuted).frame(width: 44, height: 7)
                }
                HStack {
                    Text(title)
                        .font(ClypraFont.sans(11.5, weight: .semibold))
                        .foregroundColor(isPreviewDark ? .white : Color(hex: 0x0F172A))
                    Spacer()
                    if selected {
                        Image(systemName: "checkmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundColor(p.accentOnPrimary)
                            .frame(width: 16, height: 16)
                            .background(p.accentPrimary)
                            .clipShape(Circle())
                    }
                }
            }
            .padding(8)
            .frame(maxWidth: .infinity).frame(height: 82)
            .background(canvasBg)
            .clipShape(RoundedRectangle(cornerRadius: 11))
            .overlay(
                RoundedRectangle(cornerRadius: 11)
                    .stroke(selected ? p.accentPrimary : p.borderDefault, lineWidth: selected ? 1.5 : 0.75)
            )
        }
        .buttonStyle(.plain)
    }

    private func groupedToggleRow(_ icon: ClypraIconName, tint: Color, title: String, sub: String, isOn: Binding<Bool>, p: ClypraPalette) -> some View {
        Toggle(isOn: isOn) {
            HStack(spacing: 12) {
                iconTile(icon, tint: tint)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                    Text(sub).font(ClypraFont.sans(11)).foregroundColor(p.textMuted).lineLimit(2)
                }
            }
        }
        .tint(p.accentPrimary)
        .padding(.horizontal, 16).padding(.vertical, 10)
    }
}
