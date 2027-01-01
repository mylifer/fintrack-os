import SwiftUI
import FinTrackCore
import FinTrackData

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppLock.self) private var lock
    @Environment(\.dismiss) private var dismiss
    @AppStorage("fintrack.amountsHidden") private var amountsHidden = false
    @AppStorage(LogoPrefs.key) private var onlineLogos = true
    @AppStorage(HomeStyle.key) private var homeStyle = HomeStyle.airy.rawValue
    @State private var confirmSignOut = false
    @State private var remindersOn = Reminders.isEnabled
    @State private var remindersDenied = false
    @State private var debugManage: String?

    private var appVersion: String {
        let info = Bundle.main.infoDictionary
        let v = info?["CFBundleShortVersionString"] as? String ?? "—"
        let b = info?["CFBundleVersion"] as? String ?? "—"
        return "\(v) (\(b))"
    }

    var body: some View {
        @Bindable var lock = lock
        NavigationStack {
            Form {
                if model.workspaces.count > 1 {
                    Section("Çalışma alanı") {
                        Picker("Aktif alan", selection: Binding(
                            get: { model.activeWorkspaceId ?? "" },
                            set: { model.setActiveWorkspace($0) }
                        )) {
                            ForEach(model.workspaces) { Text($0.name).tag($0.id) }
                            Text("Tüm alanlar (birleşik, salt okunur)").tag(AllWorkspaces.id)
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                    }
                }

                Section {
                    Picker("Ana sayfa", selection: $homeStyle) {
                        ForEach(HomeStyle.allCases) { Text($0.label).tag($0.rawValue) }
                    }
                } header: {
                    Text("Görünüm")
                } footer: {
                    Text((HomeStyle(rawValue: homeStyle) ?? .airy).summary)
                }

                Section("Düzenle") {
                    NavigationLink { CategoriesManageView() } label: { Label("Kategoriler", systemImage: "square.grid.2x2") }
                    NavigationLink { PeopleManageView() } label: { Label("Kişiler", systemImage: "person.2") }
                    NavigationLink { WorkspacesManageView() } label: { Label("Çalışma alanları", systemImage: "rectangle.stack") }
                    NavigationLink { CardCalendarView() } label: { Label("Kart Takvimi", systemImage: "creditcard") }
                    NavigationLink { FundTaxSettingsView() } label: { Label("Fon stopajı", systemImage: "percent") }
                }

                Section {
                    NavigationLink { DataHealthView() } label: {
                        LabeledContent {
                            let n = HealthDismiss.findings(model).count
                            if n > 0 { Text("\(n) sorun").foregroundStyle(Theme.warning) }
                        } label: {
                            Label("Veri sağlığı", systemImage: "checkmark.shield")
                        }
                    }
                }

                Section {
                    // Kilidi kapatmak ve süreyi uzatmak korumayı zayıflatır: önce kimlik sorulur
                    Toggle("\(lock.biometryName) kilidi", isOn: Binding(
                        get: { self.lock.isEnabled },
                        set: { on in
                            if on { self.lock.isEnabled = true; return }
                            Task {
                                if await self.lock.confirmWeakening("Kilidi kapatmak için") { self.lock.isEnabled = false }
                            }
                        }))
                    if lock.isEnabled {
                        Picker("Kilitle", selection: Binding(
                            get: { self.lock.graceSeconds },
                            set: { secs in
                                if secs <= self.lock.graceSeconds { self.lock.graceSeconds = secs; return }
                                Task {
                                    if await self.lock.confirmWeakening("Kilitlenme süresini uzatmak için") { self.lock.graceSeconds = secs }
                                }
                            })) {
                            ForEach(AppLock.graceOptions, id: \.seconds) { Text($0.label).tag($0.seconds) }
                        }
                    }
                    Toggle("Tutarları gizle", isOn: $amountsHidden)
                    Toggle("Çevrimiçi logolar", isOn: $onlineLogos)
                } header: {
                    Text("Gizlilik")
                } footer: {
                    Text("Uygulama arka planda seçilen süreden uzun kalınca kilitlenir. Uygulama değiştiricide içerik her zaman gizlenir. Çevrimiçi logolar açıkken yalnız tanınan marka ve banka adresleri logo için Google'a sorulur; yazdığın açıklamalar gönderilmez.")
                }

                Section {
                    Toggle("Hatırlatmalar", isOn: Binding(get: { remindersOn }, set: { v in
                        Task {
                            if v {
                                remindersOn = await Reminders.enable()
                                remindersDenied = !remindersOn
                                if remindersOn { await Reminders.reschedule(model) }
                            } else {
                                await Reminders.disable()
                                remindersOn = false
                            }
                        }
                    }))
                } header: {
                    Text("Bildirimler")
                } footer: {
                    Text(remindersDenied
                         ? "Bildirim izni verilmedi. iPhone Ayarlar → FinTrack → Bildirimler'den açabilirsin."
                         : "Kart son ödeme günü (bir gün önce ve günü), tekrarlayan ve planlı işlemler için sabah 9'da hatırlatır; vadeli mevduatın vade gününde de hatırlatır; bütçe uyarı eşiğini geçince ya da aşılınca haber verir. \"Tutarları gizle\" açıksa tutar yazılmaz.")
                }

                Section("Eşitleme") {
                    if model.pendingWrites > 0 {
                        LabeledContent("Gönderilmeyi bekleyen", value: "\(model.pendingWrites) değişiklik")
                    }
                    LabeledContent("Son güncelleme") {
                        if let d = model.lastSync {
                            Text(d.formatted(.relative(presentation: .named).locale(Locale(identifier: "tr_TR"))))
                        } else {
                            Text("—")
                        }
                    }
                    Button {
                        Task { await model.refresh() }
                    } label: {
                        HStack {
                            Text("Şimdi güncelle")
                            if model.isRefreshing { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(model.isRefreshing)
                }

                BackupCopySection()

                Section {
                    Link(destination: WebLinks.base) {
                        Label("Web'de aç", systemImage: "safari")
                    }
                } header: {
                    Text("Web")
                } footer: {
                    Text("Geri yükleme ve kategori yeniden düzenleme web'de. Banka ekstresi: Menü → Ekstre Yükle ya da banka uygulamasında Paylaş → FinTrack.")
                }

                PerfLogSection()
                CrashLogSection()

                Section("Hakkında") {
                    LabeledContent("Sürüm", value: appVersion)
                    #if DEBUG
                    if ProcessInfo.processInfo.arguments.contains("-demo") {
                        Label("Örnek veri modu — buluta hiçbir şey yazılmaz", systemImage: "testtube.2")
                            .font(.footnote).foregroundStyle(Theme.warning)
                    }
                    #endif
                }

                Section {
                    if let e = model.email { LabeledContent("Hesap", value: e) }
                    Button("Çıkış yap", role: .destructive) { confirmSignOut = true }
                }
            }
            .orbitBackdrop()
            .navigationTitle("Ayarlar")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(isPresented: Binding(get: { debugManage != nil }, set: { if !$0 { debugManage = nil } })) {
                switch debugManage {
                case "people": PeopleManageView()
                case "workspaces": WorkspacesManageView()
                case "cards": CardCalendarView()
                case "backup": Form { BackupCopySection() }
                default: CategoriesManageView()
                }
            }
            .onAppear {
                #if DEBUG
                let args = ProcessInfo.processInfo.arguments
                if let i = args.firstIndex(of: "-manage"), i + 1 < args.count { debugManage = args[i + 1] }
                #endif
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Bitti") { dismiss() } }
            }
            .confirmationDialog("Çıkış yapılsın mı?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Çıkış yap", role: .destructive) {
                    Task {
                        await model.signOut()
                        dismiss()
                    }
                }
            } message: {
                if model.pendingWrites > 0 {
                    Text("\(model.pendingWrites) değişiklik henüz buluta gönderilmedi ve çıkışta kaybolur. Önce internete bağlanıp \"Şimdi güncelle\"ye dokun.")
                } else {
                    Text("Bu cihazdaki önbellek silinir. Verilerin bulutta kalır.")
                }
            }
        }
    }
}
