import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct ProjectsListView: View {
    @ObservedObject var store: PrototypeStore
    @State private var searchBtnCenter: CGPoint = .zero
    @State private var isGridView = false
    @State private var sortByName = false
    @State private var filter: ProjectFilterOption = .all

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.05)

        let filtered = filterAndSortProjects(store.projects, filter: filter, sortByName: sortByName)
        let stats = computeProjectStats(store.projects)

        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                Text("Projects")
                    .font(ClypraFont.sans(22, weight: .bold))
                    .tracking(-0.5)
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button { store.openSpotlight(origin: searchBtnCenter) } label: {
                    ClypraIcon(name: .search, size: 18).foregroundColor(p.textPrimary)
                        .frame(width: 36, height: 36).background(glassBg).clipShape(Circle())
                }
                .background(GeometryReader { geo in
                    Color.clear.onAppear { let f = geo.frame(in: .global); searchBtnCenter = CGPoint(x: f.midX, y: f.midY) }
                })
                Button { isGridView.toggle() } label: {
                    Image(systemName: isGridView ? "list.bullet" : "square.grid.2x2")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                        .frame(width: 36, height: 36).background(glassBg).clipShape(Circle())
                }
                Button { store.showNewProjectSheet = true } label: {
                    ClypraIcon(name: .launchPlus, size: 18).foregroundColor(p.accentOnPrimary)
                        .frame(width: 36, height: 36).background(p.accentPrimary).clipShape(Circle())
                }
            }
            .frame(height: 52)

            Text(formatProjectSummaryLine(stats, formattedDuration: store.formatTimecode(stats.totalDurationSec)))
                .font(ClypraFont.sans(11.5))
                .foregroundColor(p.textMuted)
                .padding(.bottom, 10)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(ProjectFilterOption.allCases, id: \.self) { f in
                        let active = filter == f
                        Button { filter = f } label: {
                            Text(f.rawValue)
                                .font(ClypraFont.sans(12, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.bgCanvas : p.textMuted)
                                .padding(.horizontal, 13).frame(height: 32)
                                .background(active ? p.textPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    Button { sortByName.toggle() } label: {
                        Text(sortByName ? "A–Z" : "Recent")
                            .font(ClypraFont.sans(11.5, weight: .semibold))
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 12).frame(height: 32)
                            .background(p.surfaceRaised)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.bottom, 12)

            ScrollView(showsIndicators: false) {
                if filtered.isEmpty {
                    VStack(spacing: 8) {
                        ClypraIcon(name: .folder, size: 30).foregroundColor(p.textMuted)
                        Text(filter == .all ? "No projects yet" : "No matching projects")
                            .font(ClypraFont.sans(15, weight: .semibold)).foregroundColor(p.textPrimary)
                        Button(filter == .all ? "New Project" : "Show all") {
                            if filter != .all { filter = .all } else { store.showNewProjectSheet = true }
                        }
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 16).frame(height: 38)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(24)
                    .background(isDark ? p.surfaceCard : Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                } else if isGridView {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 12) {
                        ForEach(filtered) { proj in
                            let base = Color(hex: proj.clips.first?.colorSeedHex ?? 0x2B3540)
                            VStack(alignment: .leading, spacing: 6) {
                                ZStack {
                                    RoundedRectangle(cornerRadius: 10)
                                        .fill(LinearGradient(colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.44)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                        .frame(height: 98)
                                        .overlay(ClypraIcon(name: .play, size: 22).foregroundColor(.white.opacity(0.24)))
                                    if proj.missingAssetCount > 0 {
                                        VStack {
                                            HStack {
                                                Spacer()
                                                Image(systemName: "exclamationmark.triangle")
                                                    .font(.system(size: 11, weight: .semibold))
                                                    .foregroundColor(p.warning)
                                                    .padding(4)
                                                    .background(Color.black.opacity(0.65))
                                                    .clipShape(RoundedRectangle(cornerRadius: 5))
                                            }
                                            Spacer()
                                        }
                                        .padding(6)
                                    }
                                    VStack {
                                        Spacer()
                                        HStack {
                                            Spacer()
                                            Text(store.formatTimecode(proj.totalDurationSec))
                                                .font(ClypraFont.mono(9.5)).foregroundColor(.white)
                                                .padding(.horizontal, 5).padding(.vertical, 2)
                                                .background(Color.black.opacity(0.74))
                                                .clipShape(RoundedRectangle(cornerRadius: 4))
                                        }
                                    }
                                    .padding(6)
                                }
                                HStack(alignment: .top) {
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(proj.name).font(ClypraFont.sans(13, weight: .semibold)).foregroundColor(p.textPrimary).lineLimit(1)
                                        Text("\(proj.aspectRatio) · \(proj.tracks.count == 1 ? "1 track" : "\(proj.tracks.count) tracks") · \(proj.updatedAtLabel)").font(ClypraFont.sans(11)).foregroundColor(p.textMuted).lineLimit(1)
                                    }
                                    .contentShape(Rectangle())
                                    .onTapGesture { store.openProject(proj.id) }
                                    Spacer(minLength: 0)
                                    Menu {
                                        Button("Open") { store.openProject(proj.id) }
                                        Button("Duplicate") { store.duplicateProject(proj) }
                                        Button("Delete", role: .destructive) { store.deleteProjectConfirmTarget = proj }
                                    } label: {
                                        ClypraIcon(name: .more, size: 15).foregroundColor(p.textMuted).frame(width: 28, height: 28).contentShape(Rectangle())
                                    }
                                }
                            }
                        }
                    }
                    .padding(.bottom, 100)
                } else {
                    LazyVStack(spacing: 8) {
                        ForEach(filtered) { proj in
                            let base = Color(hex: proj.clips.first?.colorSeedHex ?? 0x2B3540)
                            HStack(spacing: 12) {
                                ZStack(alignment: .bottomTrailing) {
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(LinearGradient(colors: [base.blended(with: .white, fraction: 0.12), base.blended(with: .black, fraction: 0.38)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                        .frame(width: 84, height: 52)
                                    Text(store.formatTimecode(proj.totalDurationSec))
                                        .font(ClypraFont.mono(9.5)).foregroundColor(.white)
                                        .padding(.horizontal, 4).padding(.vertical, 1)
                                        .background(Color.black.opacity(0.72))
                                        .clipShape(RoundedRectangle(cornerRadius: 4))
                                        .padding(4)
                                }
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(proj.name).font(ClypraFont.sans(14.5, weight: .semibold)).foregroundColor(p.textPrimary).lineLimit(1)
                                    Text("\(proj.aspectRatio) · \(proj.tracks.count == 1 ? "1 track" : "\(proj.tracks.count) tracks") · \(proj.updatedAtLabel)")
                                        .font(ClypraFont.sans(11.5)).foregroundColor(p.textMuted).lineLimit(1)
                                    if proj.missingAssetCount > 0 {
                                        Text("\(proj.missingAssetCount) missing clip")
                                            .font(ClypraFont.sans(10.5, weight: .medium)).foregroundColor(p.warning)
                                            .padding(.horizontal, 6).padding(.vertical, 2)
                                            .background(p.warning.opacity(0.12))
                                            .clipShape(RoundedRectangle(cornerRadius: 5))
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                                .onTapGesture { store.openProject(proj.id) }
                                Menu {
                                    Button("Open") { store.openProject(proj.id) }
                                    Button("Duplicate") { store.duplicateProject(proj) }
                                    Button("Send to Desktop") { store.activeSheet = .sendToDesktop }
                                    Button("Delete", role: .destructive) { store.deleteProjectConfirmTarget = proj }
                                } label: {
                                    ClypraIcon(name: .more, size: 17).foregroundColor(p.textMuted).frame(width: 36, height: 36).contentShape(Rectangle())
                                }
                            }
                            .padding(10)
                            .background(isDark ? p.surfaceCard : Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .shadow(color: .black.opacity(isDark ? 0 : 0.04), radius: 3, y: 1)
                        }
                    }
                    .padding(.bottom, 100)
                }
            }
        }
        .padding(.horizontal, 16)
        .background(p.bgCanvas.ignoresSafeArea())
    }
}
