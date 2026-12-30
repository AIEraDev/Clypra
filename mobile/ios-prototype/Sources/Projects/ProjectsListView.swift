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
        let controlBg = isDark ? Color.white.opacity(0.06) : Color(hex: 0xF1F5F9)
        let hairlineStrong = isDark ? Color.white.opacity(0.09) : p.borderDefault

        let filtered = filterAndSortProjects(store.projects, filter: filter, sortByName: sortByName)
        let stats = computeProjectStats(store.projects)
        let hasAnyProjects = !store.projects.isEmpty

        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                Text("Projects")
                    .font(ClypraFont.sans(22, weight: .bold))
                    .tracking(-0.5)
                    .foregroundColor(p.textPrimary)
                Spacer()
                if hasAnyProjects {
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
                }
                Button { store.showNewProjectSheet = true } label: {
                    ClypraIcon(name: .launchPlus, size: 18).foregroundColor(p.accentOnPrimary)
                        .frame(width: 36, height: 36).background(p.accentPrimary).clipShape(Circle())
                }
            }
            .frame(height: 52)

            if hasAnyProjects {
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
            }

            if !hasAnyProjects {
                VStack {
                    VStack(spacing: 0) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 18)
                                .fill(p.accentPrimary.opacity(0.12))
                                .frame(width: 64, height: 64)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 18)
                                        .stroke(p.accentPrimary.opacity(0.22), lineWidth: 1)
                                )
                            ClypraIcon(name: .folder, size: 28)
                                .foregroundColor(p.accentPrimary)
                        }

                        Text("No projects yet")
                            .font(ClypraFont.sans(18, weight: .bold))
                            .tracking(-0.3)
                            .foregroundColor(p.textPrimary)
                            .padding(.top, 20)

                        Text("Start with a blank timeline or import videos and photos from your device.")
                            .font(ClypraFont.sans(13))
                            .lineSpacing(4)
                            .foregroundColor(p.textMuted)
                            .multilineTextAlignment(.center)
                            .padding(.top, 8)
                            .padding(.horizontal, 8)

                        HStack(spacing: 10) {
                            Button { store.showNewProjectSheet = true } label: {
                                HStack(spacing: 6) {
                                    ClypraIcon(name: .launchPlus, size: 15)
                                    Text("New project")
                                        .font(ClypraFont.sans(13.5, weight: .bold))
                                }
                                .foregroundColor(p.accentOnPrimary)
                                .frame(maxWidth: .infinity)
                                .frame(height: 44)
                                .background(p.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)

                            Button {
                                store.createProject(name: "Imported Edit", aspectRatio: store.defaultAspect, openPickerAfter: true)
                            } label: {
                                HStack(spacing: 6) {
                                    ClypraIcon(name: .launchImportMedia, size: 15)
                                        .foregroundColor(p.accentPrimary)
                                    Text("Import")
                                        .font(ClypraFont.sans(13.5, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                }
                                .frame(maxWidth: .infinity)
                                .frame(height: 44)
                                .background(controlBg)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairlineStrong, lineWidth: 0.5))
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.top, 24)
                    }
                    .padding(.horizontal, 24)
                    .padding(.vertical, 32)
                    .frame(maxWidth: 360)
                    .background(isDark ? Color.white.opacity(0.04) : Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(hairlineStrong, lineWidth: 0.5))

                    Text("Saved locally · Up to 4K export · Auto-saved")
                        .font(ClypraFont.sans(11.5))
                        .foregroundColor(p.textMuted.opacity(0.75))
                        .padding(.top, 16)
                }
                .padding(.bottom, 96)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
            ScrollView(showsIndicators: false) {
                if filtered.isEmpty {
                    VStack(spacing: 0) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 16)
                                .fill(p.accentPrimary.opacity(0.12))
                                .frame(width: 56, height: 56)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 16)
                                        .stroke(p.accentPrimary.opacity(0.22), lineWidth: 1)
                                )
                            ClypraIcon(name: .folder, size: 24)
                                .foregroundColor(p.accentPrimary)
                        }
                        Text("No matching projects")
                            .font(ClypraFont.sans(16.5, weight: .bold))
                            .foregroundColor(p.textPrimary)
                            .padding(.top, 16)
                        Text("Try another filter or show all drafts.")
                            .font(ClypraFont.sans(12.5))
                            .foregroundColor(p.textMuted)
                            .padding(.top, 6)
                        Button { filter = .all } label: {
                            Text("Show all")
                                .font(ClypraFont.sans(13.5, weight: .bold))
                                .foregroundColor(p.accentOnPrimary)
                                .padding(.horizontal, 20)
                                .frame(height: 44)
                                .background(p.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 20)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 28)
                    .background(isDark ? Color.white.opacity(0.04) : Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(hairlineStrong, lineWidth: 0.5))
                    .padding(.top, 12)
                } else if store.scenario.slowLoad {
                    LazyVStack(spacing: 10) {
                        ForEach(0..<3, id: \.self) { _ in
                            HStack(spacing: 12) {
                                RoundedRectangle(cornerRadius: 8)
                                    .fill(p.surfaceRaised)
                                    .frame(width: 84, height: 52)
                                VStack(alignment: .leading, spacing: 6) {
                                    RoundedRectangle(cornerRadius: 4)
                                        .fill(p.surfaceRaised)
                                        .frame(width: 140, height: 14)
                                    RoundedRectangle(cornerRadius: 4)
                                        .fill(p.surfaceRaised.opacity(0.65))
                                        .frame(width: 96, height: 10)
                                }
                                Spacer()
                            }
                            .padding(10)
                            .background(isDark ? p.surfaceCard : Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                    }
                    .padding(.bottom, 100)
                } else if isGridView {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 12) {
                        ForEach(filtered) { proj in
                            VStack(alignment: .leading, spacing: 6) {
                                ZStack {
                                    ProjectPosterImage(store: store, project: proj)
                                        .frame(height: 98)
                                        .clipShape(RoundedRectangle(cornerRadius: 10))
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
                                        Text("\(proj.aspectRatio) · \(proj.tracks.count == 1 ? "1 track" : "\(proj.tracks.count) tracks") · \(proj.displayUpdatedAt(nowEpochMs: store.nowEpochMs))").font(ClypraFont.sans(11)).foregroundColor(p.textMuted).lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                    Button {
                                        store.projectMenuTarget = proj
                                    } label: {
                                        ClypraIcon(name: .more, size: 15).foregroundColor(p.textMuted).frame(width: 28, height: 28).contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .contentShape(RoundedRectangle(cornerRadius: 10))
                            .onTapGesture { store.openProject(proj.id) }
                            .onLongPressGesture {
                                store.haptic(1)
                                store.projectMenuTarget = proj
                            }
                        }
                    }
                    .padding(.bottom, 100)
                } else {
                    LazyVStack(spacing: 8) {
                        ForEach(filtered) { proj in
                            HStack(spacing: 12) {
                                ZStack(alignment: .bottomTrailing) {
                                    ProjectPosterImage(store: store, project: proj, showPlayFallback: false)
                                        .frame(width: 84, height: 52)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                    Text(store.formatTimecode(proj.totalDurationSec))
                                        .font(ClypraFont.mono(9.5)).foregroundColor(.white)
                                        .padding(.horizontal, 4).padding(.vertical, 1)
                                        .background(Color.black.opacity(0.72))
                                        .clipShape(RoundedRectangle(cornerRadius: 4))
                                        .padding(4)
                                }
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(proj.name).font(ClypraFont.sans(14.5, weight: .semibold)).foregroundColor(p.textPrimary).lineLimit(1)
                                    Text("\(proj.aspectRatio) · \(proj.tracks.count == 1 ? "1 track" : "\(proj.tracks.count) tracks") · \(proj.displayUpdatedAt(nowEpochMs: store.nowEpochMs))")
                                        .font(ClypraFont.sans(11.5)).foregroundColor(p.textMuted).lineLimit(1)
                                    if proj.missingAssetCount > 0 {
                                        HStack(spacing: 4) {
                                            Image(systemName: "exclamationmark.triangle")
                                                .font(.system(size: 10, weight: .semibold))
                                            Text(proj.missingAssetCount == 1 ? "1 missing clip" : "\(proj.missingAssetCount) missing clips")
                                                .font(ClypraFont.sans(10.5, weight: .medium))
                                        }
                                        .foregroundColor(p.warning)
                                        .padding(.horizontal, 6).padding(.vertical, 2)
                                        .background(p.warning.opacity(0.12))
                                        .clipShape(RoundedRectangle(cornerRadius: 5))
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                Button {
                                    store.projectMenuTarget = proj
                                } label: {
                                    ClypraIcon(name: .more, size: 17).foregroundColor(p.textMuted).frame(width: 36, height: 36).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(10)
                            .background(isDark ? p.surfaceCard : Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .shadow(color: .black.opacity(isDark ? 0 : 0.04), radius: 3, y: 1)
                            .contentShape(RoundedRectangle(cornerRadius: 12))
                            .onTapGesture { store.openProject(proj.id) }
                            .onLongPressGesture {
                                store.haptic(1)
                                store.projectMenuTarget = proj
                            }
                        }
                    }
                    .padding(.bottom, 100)
                }
            }
            } // end else hasAnyProjects
        }
        .padding(.horizontal, 16)
        .background(p.bgCanvas.ignoresSafeArea())
    }
}
