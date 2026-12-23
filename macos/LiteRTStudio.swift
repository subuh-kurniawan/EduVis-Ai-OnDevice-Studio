import AVFoundation
import Carbon.HIToolbox
import Cocoa
import CoreImage
import Darwin
import Speech
import UniformTypeIdentifiers
import WebKit

// MARK: - Network Discovery & CoreImage QR Helper

private struct LanInterfaceAddress: Hashable {
    let name: String
    let ip: String
}

private func discoverLocalIPv4Addresses() -> [LanInterfaceAddress] {
    var result: [LanInterfaceAddress] = []
    var ifaddrPtr: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ifaddrPtr) == 0, let firstAddr = ifaddrPtr else {
        return result
    }
    defer { freeifaddrs(ifaddrPtr) }

    var cursor: UnsafeMutablePointer<ifaddrs>? = firstAddr
    while let current = cursor {
        let iface = current.pointee
        let flags = Int32(iface.ifa_flags)
        let isUp = (flags & IFF_UP) != 0
        let isLoopback = (flags & IFF_LOOPBACK) != 0

        if isUp && !isLoopback, let addr = iface.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
            var hostBuffer = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            let err = getnameinfo(
                addr,
                socklen_t(addr.pointee.sa_len),
                &hostBuffer,
                socklen_t(hostBuffer.count),
                nil,
                0,
                NI_NUMERICHOST
            )
            if err == 0 {
                let ip = String(cString: hostBuffer)
                if !ip.hasPrefix("169.254.") && !ip.hasPrefix("127.") {
                    let name = String(cString: iface.ifa_name)
                    let item = LanInterfaceAddress(name: name, ip: ip)
                    if !result.contains(item) {
                        result.append(item)
                    }
                }
            }
        }
        cursor = iface.ifa_next
    }

    result.sort { lhs, rhs in
        func rank(_ n: String) -> Int {
            if n == "en0" { return 0 }
            if n.hasPrefix("en") { return 1 }
            return 2
        }
        return rank(lhs.name) < rank(rhs.name)
    }
    return result
}

private func generateQRImage(for text: String, size: CGFloat = 220) -> NSImage? {
    guard let data = text.data(using: .utf8),
          let filter = CIFilter(name: "CIQRCodeGenerator") else {
        return nil
    }
    filter.setValue(data, forKey: "inputMessage")
    filter.setValue("M", forKey: "inputCorrectionLevel")
    guard let output = filter.outputImage else { return nil }

    let extent = output.extent.integral
    let scale = max(1, floor(size / max(extent.width, extent.height)))
    let transformed = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    let context = CIContext(options: nil)
    guard let cgImage = context.createCGImage(transformed, from: transformed.extent) else {
        return nil
    }
    return NSImage(cgImage: cgImage, size: NSSize(width: size, height: size))
}

// MARK: - Apple Liquid Glass UI Primitives

@MainActor
private final class QuickAskPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) {
        orderOut(sender)
    }
}

@MainActor
final class LiquidGlassSurfaceView: NSVisualEffectView {
    private let cornerRadius: CGFloat
    private let borderAlpha: CGFloat
    private let sheenLayer = CAGradientLayer()

    private static func makeRoundedMaskImage(cornerRadius: CGFloat) -> NSImage {
        let edge = cornerRadius * 2 + 2
        let size = NSSize(width: edge, height: edge)
        let img = NSImage(size: size, flipped: false) { rect in
            NSColor.black.setFill()
            NSBezierPath(roundedRect: rect, xRadius: cornerRadius, yRadius: cornerRadius).fill()
            return true
        }
        img.capInsets = NSEdgeInsets(top: cornerRadius, left: cornerRadius, bottom: cornerRadius, right: cornerRadius)
        img.resizingMode = .stretch
        return img
    }

    init(
        cornerRadius: CGFloat,
        material: NSVisualEffectView.Material = .hudWindow,
        blendingMode: NSVisualEffectView.BlendingMode = .withinWindow,
        borderAlpha: CGFloat = 0.22
    ) {
        self.cornerRadius = cornerRadius
        self.borderAlpha = borderAlpha
        super.init(frame: .zero)
        self.material = material
        self.blendingMode = blendingMode
        self.state = .followsWindowActiveState
        self.maskImage = Self.makeRoundedMaskImage(cornerRadius: cornerRadius)
        wantsLayer = true
        layer?.cornerRadius = cornerRadius
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        layer?.borderWidth = 1.0

        sheenLayer.startPoint = CGPoint(x: 0.5, y: 1.0)
        sheenLayer.endPoint = CGPoint(x: 0.5, y: 0.0)
        sheenLayer.locations = [0.0, 0.35, 1.0]
        layer?.addSublayer(sheenLayer)

        updateAppearance()
    }

    required init?(coder: NSCoder) {
        self.cornerRadius = 16
        self.borderAlpha = 0.22
        super.init(coder: coder)
    }

    override func layout() {
        super.layout()
        sheenLayer.frame = bounds
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateAppearance()
    }

    private func updateAppearance() {
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        if isDark {
            layer?.borderColor = NSColor.white.withAlphaComponent(borderAlpha).cgColor
            sheenLayer.colors = [
                NSColor.white.withAlphaComponent(0.10).cgColor,
                NSColor.white.withAlphaComponent(0.02).cgColor,
                NSColor.clear.cgColor,
            ]
        } else {
            layer?.borderColor = NSColor.black.withAlphaComponent(min(borderAlpha * 0.55, 0.13)).cgColor
            sheenLayer.colors = [
                NSColor.white.withAlphaComponent(0.52).cgColor,
                NSColor.white.withAlphaComponent(0.12).cgColor,
                NSColor.clear.cgColor,
            ]
        }
    }
}

@MainActor
private final class GlassShadowContainerView: NSView {
    private let cornerRadius: CGFloat

    init(cornerRadius: CGFloat) {
        self.cornerRadius = cornerRadius
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = false
        updateShadow()
    }

    required init?(coder: NSCoder) {
        self.cornerRadius = 24
        super.init(coder: coder)
    }

    override func layout() {
        super.layout()
        layer?.shadowPath = CGPath(
            roundedRect: bounds,
            cornerWidth: cornerRadius,
            cornerHeight: cornerRadius,
            transform: nil
        )
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateShadow()
    }

    private func updateShadow() {
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        layer?.shadowColor = NSColor.black.cgColor
        layer?.shadowOpacity = isDark ? 0.44 : 0.14
        layer?.shadowRadius = isDark ? 30 : 26
        layer?.shadowOffset = CGSize(width: 0, height: isDark ? -12 : -10)
    }
}

@MainActor
final class AmbientGlowBackdropView: NSView {
    private let glowLayer = CAGradientLayer()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        setupGlow()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        wantsLayer = true
        setupGlow()
    }

    private func setupGlow() {
        glowLayer.type = .radial
        glowLayer.startPoint = CGPoint(x: 0.5, y: 0.5)
        glowLayer.endPoint = CGPoint(x: 1.0, y: 1.0)
        layer?.insertSublayer(glowLayer, at: 0)
        updateGlowColors()

        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            let pulse = CABasicAnimation(keyPath: "opacity")
            pulse.fromValue = 0.55
            pulse.toValue = 1.0
            pulse.duration = 4.0
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            glowLayer.add(pulse, forKey: "ambientPulse")
        } else {
            glowLayer.opacity = 0.72
        }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateGlowColors()
    }

    private func updateGlowColors() {
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        if isDark {
            glowLayer.colors = [
                NSColor(calibratedRed: 0.37, green: 0.36, blue: 0.90, alpha: 0.38).cgColor,
                NSColor(calibratedRed: 0.04, green: 0.52, blue: 1.0, alpha: 0.26).cgColor,
                NSColor(calibratedRed: 0.12, green: 0.38, blue: 0.92, alpha: 0.08).cgColor,
                NSColor.clear.cgColor,
            ]
        } else {
            glowLayer.colors = [
                NSColor(calibratedRed: 0.04, green: 0.52, blue: 1.0, alpha: 0.28).cgColor,
                NSColor(calibratedRed: 0.37, green: 0.36, blue: 0.90, alpha: 0.18).cgColor,
                NSColor(calibratedRed: 0.18, green: 0.42, blue: 0.88, alpha: 0.06).cgColor,
                NSColor.clear.cgColor,
            ]
        }
        glowLayer.locations = [0.0, 0.28, 0.62, 1.0]
    }

    override func layout() {
        super.layout()
        let side = max(bounds.width, bounds.height) * 0.85
        glowLayer.frame = CGRect(
            x: bounds.midX - side / 2,
            y: bounds.midY - side / 2,
            width: side,
            height: side
        )
    }
}

@MainActor
private final class SplashProgressTrackView: NSView {
    private let barLayer = CAGradientLayer()
    private let barWidth: CGFloat = 88

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.cornerRadius = 2
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true

        barLayer.colors = [
            NSColor(calibratedRed: 0.04, green: 0.52, blue: 1.0, alpha: 1.0).cgColor,
            NSColor(calibratedRed: 0.37, green: 0.36, blue: 0.90, alpha: 1.0).cgColor,
        ]
        barLayer.startPoint = CGPoint(x: 0.0, y: 0.5)
        barLayer.endPoint = CGPoint(x: 1.0, y: 0.5)
        barLayer.cornerRadius = 2
        layer?.addSublayer(barLayer)

        updateAppearance()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
    }

    override func layout() {
        super.layout()
        barLayer.frame = CGRect(x: 0, y: 0, width: barWidth, height: bounds.height)
        startAnimationIfNeeded()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateAppearance()
    }

    private func updateAppearance() {
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        layer?.backgroundColor = isDark
            ? NSColor.white.withAlphaComponent(0.12).cgColor
            : NSColor.black.withAlphaComponent(0.08).cgColor
    }

    private func startAnimationIfNeeded() {
        guard bounds.width > barWidth else { return }
        barLayer.removeAnimation(forKey: "slide")
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            barLayer.position = CGPoint(x: bounds.midX, y: bounds.midY)
            return
        }
        let anim = CABasicAnimation(keyPath: "position.x")
        anim.fromValue = -barWidth / 2
        anim.toValue = bounds.width + barWidth / 2
        anim.duration = 1.35
        anim.repeatCount = .infinity
        anim.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        barLayer.add(anim, forKey: "slide")
    }

    func stopAnimation() {
        barLayer.removeAnimation(forKey: "slide")
    }
}

@MainActor
final class GlassPillButton: NSButton {
    enum Style {
        case subtle
        case accent
    }

    private let style: Style
    private let bgGradient = CAGradientLayer()
    private var tracking: NSTrackingArea?
    private var isHovered = false

    init(
        title: String = "",
        symbolName: String? = nil,
        style: Style = .subtle,
        target: AnyObject?,
        action: Selector?
    ) {
        self.style = style
        super.init(frame: .zero)
        self.target = target
        self.action = action
        self.isBordered = false
        self.bezelStyle = .regularSquare
        self.focusRingType = .none
        self.wantsLayer = true
        self.translatesAutoresizingMaskIntoConstraints = false

        if let symbolName,
           let img = NSImage(systemSymbolName: symbolName, accessibilityDescription: title.isEmpty ? symbolName : title) {
            self.image = img
            self.imagePosition = title.isEmpty ? .imageOnly : .imageLeading
            self.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 12.5, weight: .semibold)
        }
        self.title = title
        self.font = .systemFont(ofSize: 12, weight: .semibold)

        layer?.cornerRadius = 14
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        layer?.borderWidth = 1.0

        if style == .accent {
            bgGradient.colors = [
                NSColor(calibratedRed: 0.04, green: 0.52, blue: 1.0, alpha: 0.96).cgColor,
                NSColor(calibratedRed: 0.37, green: 0.36, blue: 0.90, alpha: 0.96).cgColor,
            ]
            bgGradient.startPoint = CGPoint(x: 0.0, y: 0.5)
            bgGradient.endPoint = CGPoint(x: 1.0, y: 0.5)
            layer?.insertSublayer(bgGradient, at: 0)
        }

        updateVisuals()
    }

    required init?(coder: NSCoder) {
        self.style = .subtle
        super.init(coder: coder)
    }

    override var isEnabled: Bool {
        didSet { updateVisuals() }
    }

    override var intrinsicContentSize: NSSize {
        let base = super.intrinsicContentSize
        let padX: CGFloat = title.isEmpty ? 12 : 16
        return NSSize(width: max(28, base.width + padX), height: 28)
    }

    override func layout() {
        super.layout()
        bgGradient.frame = bounds
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateVisuals()
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        tracking = area
    }

    override func resetCursorRects() {
        addCursorRect(bounds, cursor: .pointingHand)
    }

    override func mouseEntered(with event: NSEvent) {
        guard isEnabled else { return }
        isHovered = true
        updateVisuals()
        animateScale(1.025)
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        updateVisuals()
        animateScale(1.0)
    }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        animateScale(0.965)
        super.mouseDown(with: event)
        animateScale(isHovered ? 1.025 : 1.0)
    }

    private func animateScale(_ scale: CGFloat) {
        guard let layer else { return }
        let anim = CABasicAnimation(keyPath: "transform")
        var t = CATransform3DIdentity
        t = CATransform3DTranslate(t, bounds.midX, bounds.midY, 0)
        t = CATransform3DScale(t, scale, scale, 1)
        t = CATransform3DTranslate(t, -bounds.midX, -bounds.midY, 0)
        anim.toValue = NSValue(caTransform3D: t)
        anim.duration = 0.14
        anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(anim, forKey: "scale")
        layer.transform = t
    }

    private func updateVisuals() {
        alphaValue = isEnabled ? 1.0 : 0.45
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        switch style {
        case .accent:
            contentTintColor = .white
            attributedTitle = NSAttributedString(
                string: title,
                attributes: [
                    .font: NSFont.systemFont(ofSize: 12, weight: .semibold),
                    .foregroundColor: NSColor.white,
                ]
            )
            layer?.borderColor = NSColor.white.withAlphaComponent(isHovered ? 0.42 : 0.25).cgColor
        case .subtle:
            let fg: NSColor = isDark ? .white.withAlphaComponent(0.92) : .labelColor
            contentTintColor = fg
            if !title.isEmpty {
                attributedTitle = NSAttributedString(
                    string: title,
                    attributes: [
                        .font: NSFont.systemFont(ofSize: 12, weight: .medium),
                        .foregroundColor: fg,
                    ]
                )
            }
            if isDark {
                layer?.backgroundColor = NSColor.white.withAlphaComponent(isHovered ? 0.14 : 0.07).cgColor
                layer?.borderColor = NSColor.white.withAlphaComponent(isHovered ? 0.28 : 0.14).cgColor
            } else {
                layer?.backgroundColor = NSColor.black.withAlphaComponent(isHovered ? 0.08 : 0.04).cgColor
                layer?.borderColor = NSColor.black.withAlphaComponent(isHovered ? 0.18 : 0.10).cgColor
            }
        }
    }
}

@MainActor
final class WindowDragBarView: NSVisualEffectView {
    private let hairline = NSView()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        material = .headerView
        blendingMode = .behindWindow
        state = .followsWindowActiveState
        wantsLayer = true

        hairline.wantsLayer = true
        hairline.translatesAutoresizingMaskIntoConstraints = false
        addSubview(hairline)
        NSLayoutConstraint.activate([
            hairline.leadingAnchor.constraint(equalTo: leadingAnchor),
            hairline.trailingAnchor.constraint(equalTo: trailingAnchor),
            hairline.bottomAnchor.constraint(equalTo: bottomAnchor),
            hairline.heightAnchor.constraint(equalToConstant: 1),
        ])
        updateHairline()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
    }

    override var mouseDownCanMoveWindow: Bool { true }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateHairline()
    }

    private func updateHairline() {
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        hairline.layer?.backgroundColor = isDark
            ? NSColor.white.withAlphaComponent(0.09).cgColor
            : NSColor.black.withAlphaComponent(0.08).cgColor
    }
}

// MARK: - Main Application Delegate

private enum NativeLayout {
    static let toolbarHeight: CGFloat = 52
    static let panelInset: CGFloat = 24
    static let sectionSpacing: CGFloat = 12
    static let controlSpacing: CGFloat = 8
}

private enum MainToolbarItemID {
    static let status = NSToolbarItem.Identifier("LiteRTStudioStatusItem")
    static let brand = NSToolbarItem.Identifier("LiteRTStudioBrandItem")
    static let actions = NSToolbarItem.Identifier("LiteRTStudioActionsItem")
}

@MainActor
final class AppDelegate: NSObject,
    NSApplicationDelegate,
    NSMenuDelegate,
    NSWindowDelegate,
    NSToolbarDelegate,
    WKUIDelegate,
    WKNavigationDelegate,
    WKDownloadDelegate,
    WKScriptMessageHandler
{
    private var window: NSWindow!
    private var webView: WKWebView!
    private var popupWindows: [NSWindow] = []
    private var lastFindQuery = ""
    private var splashView: NSVisualEffectView!
    private var splashStatusLabel: NSTextField!
    private var splashProgress: NSProgressIndicator!
    private var splashTrackView: SplashProgressTrackView?
    private var headerStatusDot: NSView!
    private var headerStatusLabel: NSTextField!
    private var headerCenterBadge: NSView?
    private var headerQuickAskBtn: GlassPillButton?
    private var headerTextSizeButton: GlassPillButton?
    private var conversationFontSizePopover: NSPopover?
    private var conversationFontSizeSlider: NSSlider?
    private var conversationFontSizeLabel: NSTextField?
    private var currentConversationFontSize = 14
    private var toolbarStatusView: NSView?
    private var toolbarBrandView: NSView?
    private var toolbarActionsView: NSView?

    private var statusItem: NSStatusItem?
    private var statusMenuStatusItem: NSMenuItem?
    private var statusMenuURLItem: NSMenuItem?
    private var statusMenuPIDItem: NSMenuItem?
    private var statusMenuStartItem: NSMenuItem?
    private var statusMenuRestartItem: NSMenuItem?
    private var statusMenuStopItem: NSMenuItem?
    private var backendProcess: Process?
    private var readinessTimer: Timer?
    private var hasLoadedMainApp = false
    private var hasAutoLaunchedChromeHost = false
    private var nativeSpeechEngine: AVAudioEngine?
    private var nativeSpeechRequest: SFSpeechAudioBufferRecognitionRequest?
    private var nativeSpeechTask: SFSpeechRecognitionTask?
    private var nativeSpeechSilenceTimer: Timer?
    private var nativeSpeechLatestText: String = ""
    private var nativeSpeechStopping = false
    private var hasCheckedPortableModels = false
    private var hasManagedLauncher = false
    private var backendOnlyLauncher = false
    private var serviceStatusPanel: NSPanel?
    private var serviceHTTPLabel: NSTextField?
    private var serviceHTTPSLabel: NSTextField?
    private var serviceLauncherLabel: NSTextField?
    private var serviceNetworkLabel: NSTextField?
    private var serviceTelemetryLabel: NSTextField?
    private var serviceModelsLabel: NSTextField?
    private var globalHotKeyRef: EventHotKeyRef?
    private var globalHotKeyHandler: EventHandlerRef?
    private var serviceUpdatedLabel: NSTextField?
    private var serviceRefreshButton: NSButton?
    private var serviceRestartButton: NSButton?
    private var isRefreshingServices = false
    private var serviceRefreshTimer: Timer?

    // Quick Ask Liquid Glass Floating HUD
    private var quickAskPanel: NSPanel?
    private var quickAskField: NSTextField?
    private var quickAskModeSegment: NSSegmentedControl?
    private var quickAskClipboardBtn: GlassPillButton?
    private var quickAskClipboardText: String?
    private var quickAskClipboardImageDataUrl: String?
    private var currentWebMode: String = "genui"

    // LAN QR Panel
    private var lanPanel: NSPanel?
    private var lanAddressPicker: NSPopUpButton?
    private var lanURLField: NSTextField?
    private var lanQRImageView: NSImageView?
    private var lanHintLabel: NSTextField?
    private var lanCopyButton: GlassPillButton?
    private var lanOpenButton: GlassPillButton?
    private var lanAddresses: [LanInterfaceAddress] = []
    private var lanHttpsAvailable = false

    private let projectDir: String
    private let pythonExec: String
    private let webPort: Int
    private let httpsPort: Int
    private let portableBundle: Bool
    private let resourcesDir: URL
    private let frameworksDir: URL

    private var localURL: URL {
        URL(string: "http://127.0.0.1:\(webPort)/")!
    }

    override init() {
        let info = Bundle.main.infoDictionary ?? [:]
        let isPortableBundle = info["LiteRTPortableBundle"] as? Bool == true
        let resourcesURL = Bundle.main.resourceURL
            ?? Bundle.main.bundleURL.appendingPathComponent("Contents/Resources", isDirectory: true)
        let frameworksURL = Bundle.main.privateFrameworksURL
            ?? Bundle.main.bundleURL.appendingPathComponent("Contents/Frameworks", isDirectory: true)
        self.portableBundle = isPortableBundle
        self.resourcesDir = resourcesURL
        self.frameworksDir = frameworksURL
        self.projectDir = isPortableBundle
            ? resourcesURL.appendingPathComponent("app", isDirectory: true).path
            : ((info["LiteRTProjectDirectory"] as? String) ?? FileManager.default.currentDirectoryPath)
        self.pythonExec = isPortableBundle
            ? frameworksURL
                .appendingPathComponent("Python.framework/Versions/3.14/bin/python3.14").path
            : ((info["LiteRTPythonExecutable"] as? String) ?? "/usr/bin/python3")
        self.webPort = (info["LiteRTWebPort"] as? Int) ?? 47832
        self.httpsPort = (info["LiteRTHttpsPort"] as? Int) ?? 3444
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMainMenu()
        setupStatusBarItem()
        setupMainWindow()
        registerGlobalQuickAskHotKey()
        startOrAttachLocalServer()
        NSApp.activate(ignoringOtherApps: true)
    }

    /// Mendaftarkan pintasan global sistem `⌥Space` via Carbon HIToolbox agar Quick Ask HUD
    /// dapat dipanggil dari aplikasi macOS mana saja; callback C di-dispatch ke MainActor.
    private func registerGlobalQuickAskHotKey() {
        var eventType = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )
        let selfPtr = Unmanaged.passUnretained(self).toOpaque()
        let status = InstallEventHandler(
            GetApplicationEventTarget(),
            { _, _, userData in
                guard let userData else { return noErr }
                let delegate = Unmanaged<AppDelegate>.fromOpaque(userData).takeUnretainedValue()
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        delegate.openQuickAskPanel()
                    }
                }
                return noErr
            },
            1,
            &eventType,
            selfPtr,
            &globalHotKeyHandler
        )
        guard status == noErr else { return }
        let hotKeyID = EventHotKeyID(signature: OSType(0x4C525453), id: UInt32(1)) // 'LRTS'
        RegisterEventHotKey(
            UInt32(kVK_Space),
            UInt32(optionKey),
            hotKeyID,
            GetApplicationEventTarget(),
            0,
            &globalHotKeyRef
        )
    }

    private func unregisterGlobalQuickAskHotKey() {
        if let ref = globalHotKeyRef {
            UnregisterEventHotKey(ref)
            globalHotKeyRef = nil
        }
        if let handler = globalHotKeyHandler {
            RemoveEventHandler(handler)
            globalHotKeyHandler = nil
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            window.makeKeyAndOrderFront(nil)
        }
        return true
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.first else { return }
        handleDroppedFileURL(url)
    }

    /// Menangani file gambar atau teks/kode yang di-drop ke ikon aplikasi di Dock macOS
    /// dan langsung meneruskannya ke WebView melalui bridge `__litertQuickAsk`.
    private func handleDroppedFileURL(_ url: URL) {
        let ext = url.pathExtension.lowercased()
        let fileName = url.lastPathComponent
        let imageExts: Set<String> = ["png", "jpg", "jpeg", "webp", "gif"]
        if imageExts.contains(ext), let data = try? Data(contentsOf: url), data.count <= 12_000_000 {
            let mime =
                ext == "png" ? "image/png" : (ext == "webp" ? "image/webp" : (ext == "gif" ? "image/gif" : "image/jpeg"))
            let dataUrl = "data:\(mime);base64,\(data.base64EncodedString())"
            showMainWindow()
            dispatchQuickAskPayload([
                "prompt": "Analisis gambar \"\(fileName)\" ini secara jelas dan terstruktur.",
                "imageDataUrl": dataUrl,
                "mode": "chat",
                "autoSend": true,
            ])
            return
        }
        if let rawText = try? String(contentsOf: url, encoding: .utf8) {
            let trimmed = String(rawText.prefix(12000))
            showMainWindow()
            dispatchQuickAskPayload([
                "prompt": "Analisis dan rangkum poin penting dari file \"\(fileName)\":",
                "clipboardText": trimmed,
                "mode": "auto",
                "autoSend": true,
            ])
        }
    }

    private func dispatchQuickAskPayload(_ payload: [String: Any]) {
        guard let jsonData = try? JSONSerialization.data(withJSONObject: payload, options: []),
              let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
        let js = """
        (function(){
          const payload = \(jsonStr);
          if (typeof window.__litertQuickAsk === 'function') {
            window.__litertQuickAsk(payload);
          }
        })();
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    func applicationWillTerminate(_ notification: Notification) {
        unregisterGlobalQuickAskHotKey()
        readinessTimer?.invalidate()
        readinessTimer = nil
        serviceRefreshTimer?.invalidate()
        serviceRefreshTimer = nil
        terminateManagedBackend()
    }

    func windowWillClose(_ notification: Notification) {
        guard let closingWindow = notification.object as? NSWindow,
              closingWindow === serviceStatusPanel else {
            return
        }
        serviceRefreshTimer?.invalidate()
        serviceRefreshTimer = nil
    }

    // MARK: - Menus & Status Bar Tray

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "EduVis Chrome On-Device AI Studio")
        appMenu.addItem(withTitle: "Tentang EduVis Chrome On-Device AI Studio", action: #selector(showAbout), keyEquivalent: "")
        appMenu.addItem(.separator())
        if portableBundle {
            let importModelItem = appMenu.addItem(
                withTitle: "Impor Model LiteRT-LM...",
                action: #selector(importModelFromMenu),
                keyEquivalent: ""
            )
            importModelItem.target = self
        }
        appMenu.addItem(withTitle: "Quick Ask Floating HUD...", action: #selector(openQuickAskPanel), keyEquivalent: "K")
        appMenu.addItem(withTitle: "Command Palette AI...", action: #selector(triggerWebCommandPalette), keyEquivalent: "k")
        appMenu.addItem(withTitle: "Tangkap Area Layar → Vision...", action: #selector(captureScreenToVision), keyEquivalent: "S")
        appMenu.addItem(withTitle: "Bagikan Jaringan & QR Code...", action: #selector(openLanSharePanel), keyEquivalent: "l")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Sembunyikan EduVis Chrome On-Device AI Studio", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Keluar EduVis Chrome On-Device AI Studio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(
            withTitle: "Cetak / Simpan PDF...",
            action: #selector(printChatAsPDF),
            keyEquivalent: "p"
        )
        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Urungkan", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Ulangi", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Potong", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Salin", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Tempel", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Pilih Semua", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "Tampilan")
        viewMenu.addItem(withTitle: "Muat Ulang", action: #selector(reloadWebView), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Temukan di Halaman...", action: #selector(triggerFindInPage), keyEquivalent: "f")
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Perbesar", action: #selector(zoomIn), keyEquivalent: "+")
        viewMenu.addItem(withTitle: "Perkecil", action: #selector(zoomOut), keyEquivalent: "-")
        viewMenu.addItem(withTitle: "Ukuran Asli", action: #selector(zoomReset), keyEquivalent: "0")
        viewMenu.addItem(.separator())
        let fullScreenItem = viewMenu.addItem(
            withTitle: "Layar Penuh",
            action: #selector(NSWindow.toggleFullScreen(_:)),
            keyEquivalent: "f"
        )
        fullScreenItem.keyEquivalentModifierMask = [.command, .control]
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        let netMenuItem = NSMenuItem()
        let netMenu = NSMenu(title: "Jaringan")
        netMenu.addItem(withTitle: "Status Layanan...", action: #selector(openServiceStatusPanel), keyEquivalent: "")
        netMenu.addItem(withTitle: "Bagikan ke Wi-Fi / LAN & QR Code...", action: #selector(openLanSharePanel), keyEquivalent: "L")
        netMenu.addItem(withTitle: "Hubungkan Chrome Host (On-Device AI)", action: #selector(openChromeHostForRelay), keyEquivalent: "")
        netMenu.addItem(withTitle: "Buka di Browser Default", action: #selector(openInDefaultBrowser), keyEquivalent: "o")
        netMenuItem.submenu = netMenu
        mainMenu.addItem(netMenuItem)

        NSApp.mainMenu = mainMenu
    }

    private func setupStatusBarItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            button.image = NSImage(systemSymbolName: "sparkles", accessibilityDescription: "EduVis Chrome On-Device AI Studio")
        }
        let menu = NSMenu()
        menu.delegate = self
        statusMenuStatusItem = menu.addItem(
            withTitle: "Server: Memeriksa...",
            action: nil,
            keyEquivalent: ""
        )
        statusMenuURLItem = menu.addItem(
            withTitle: "URL: \(localURL.absoluteString)",
            action: nil,
            keyEquivalent: ""
        )
        statusMenuPIDItem = menu.addItem(
            withTitle: "PID: —",
            action: nil,
            keyEquivalent: ""
        )
        menu.addItem(.separator())
        statusMenuStartItem = menu.addItem(
            withTitle: "Mulai Server",
            action: #selector(startServerFromStatusMenu),
            keyEquivalent: ""
        )
        statusMenuStartItem?.target = self
        statusMenuRestartItem = menu.addItem(
            withTitle: "Mulai Ulang Server",
            action: #selector(restartServerFromStatusMenu),
            keyEquivalent: ""
        )
        statusMenuRestartItem?.target = self
        statusMenuStopItem = menu.addItem(
            withTitle: "Hentikan Server",
            action: #selector(stopServerFromStatusMenu),
            keyEquivalent: ""
        )
        statusMenuStopItem?.target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Tampilkan EduVis Chrome On-Device AI Studio", action: #selector(showMainWindow), keyEquivalent: "")
        if portableBundle {
            let importModelItem = menu.addItem(
                withTitle: "Impor Model LiteRT-LM...",
                action: #selector(importModelFromMenu),
                keyEquivalent: ""
            )
            importModelItem.target = self
        }
        menu.addItem(withTitle: "Quick Ask Liquid Glass HUD (⌥Space / ⌘⇧K)", action: #selector(openQuickAskPanel), keyEquivalent: "")
        menu.addItem(withTitle: "Tanya dari Clipboard Sekarang...", action: #selector(askClipboardNow), keyEquivalent: "")
        menu.addItem(withTitle: "Ringkas Clipboard 1-Klik", action: #selector(summarizeClipboardNow), keyEquivalent: "")
        menu.addItem(withTitle: "Terjemahkan Clipboard (ID ⇄ EN)", action: #selector(translateClipboardNow), keyEquivalent: "")
        menu.addItem(withTitle: "Tangkap Area Layar → Vision (⌘⇧S)", action: #selector(captureScreenToVision), keyEquivalent: "")
        menu.addItem(withTitle: "Tangkap Layar → Ekstrak Teks / OCR", action: #selector(captureScreenForOCR), keyEquivalent: "")
        menu.addItem(withTitle: "Tangkap Layar → Analisis Error / UI", action: #selector(captureScreenForDebug), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Status Layanan...", action: #selector(openServiceStatusPanel), keyEquivalent: "")
        menu.addItem(withTitle: "Bagikan LAN & QR Code...", action: #selector(openLanSharePanel), keyEquivalent: "")
        menu.addItem(withTitle: "Buka di Browser", action: #selector(openInDefaultBrowser), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Keluar EduVis Chrome On-Device AI Studio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.menu = menu
        statusItem = item
    }

    func menuWillOpen(_ menu: NSMenu) {
        refreshStatusMenu()
    }

    private func refreshStatusMenu() {
        statusMenuStatusItem?.title = "Server: Memeriksa..."
        statusMenuURLItem?.title = "URL: \(localURL.absoluteString)"
        statusMenuPIDItem?.title = backendProcess?.isRunning == true
            ? "PID: \(backendProcess!.processIdentifier)"
            : "PID: —"
        statusMenuStartItem?.isEnabled = false
        statusMenuRestartItem?.isEnabled = false
        statusMenuStopItem?.isEnabled = false

        probeWebReady { [weak self] ready in
            guard let self else { return }
            self.updateStatusMenu(serverRunning: ready)
        }
    }

    private func updateStatusMenu(serverRunning: Bool) {
        statusMenuStatusItem?.title = serverRunning ? "Server: Berjalan" : "Server: Berhenti"
        statusMenuURLItem?.title = "URL: \(localURL.absoluteString)"
        statusMenuPIDItem?.title = backendProcess?.isRunning == true
            ? "PID: \(backendProcess!.processIdentifier)"
            : "PID: —"

        let hasManagedServer = backendProcess?.isRunning == true
        statusMenuStartItem?.isEnabled = !serverRunning
        statusMenuRestartItem?.isEnabled = hasManagedServer
        statusMenuStopItem?.isEnabled = hasManagedServer
    }

    @objc private func startServerFromStatusMenu() {
        hasAutoLaunchedChromeHost = false
        startOrAttachLocalServer()
        refreshStatusMenu()
    }

    @objc private func restartServerFromStatusMenu() {
        terminateManagedBackend()
        hasAutoLaunchedChromeHost = false
        startOrAttachLocalServer()
        refreshStatusMenu()
    }

    @objc private func stopServerFromStatusMenu() {
        terminateManagedBackend()
        refreshStatusMenu()
    }

    // MARK: - Frameless Liquid Glass Window & Chrome

    private func setupMainWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1380, height: 890)
        let win = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        win.title = "EduVis Chrome On-Device AI Studio"
        win.titleVisibility = .visible
        win.titlebarAppearsTransparent = true
        win.toolbarStyle = .unifiedCompact
        win.isMovableByWindowBackground = false
        win.appearance = NSApp.effectiveAppearance
        win.minSize = NSSize(width: 920, height: 620)
        win.delegate = self
        win.center()

        let root = NSView(frame: rect)
        root.autoresizingMask = [.width, .height]

        let titlebarGlass = NSVisualEffectView()
        titlebarGlass.material = .titlebar
        titlebarGlass.blendingMode = .behindWindow
        titlebarGlass.state = .followsWindowActiveState
        titlebarGlass.translatesAutoresizingMaskIntoConstraints = false

        // Left Status Capsule (placed cleanly right of macOS traffic lights)
        let statusCapsule = LiquidGlassSurfaceView(
            cornerRadius: 14,
            material: .hudWindow,
            blendingMode: .withinWindow,
            borderAlpha: 0.18
        )
        statusCapsule.translatesAutoresizingMaskIntoConstraints = false

        let dot = NSView()
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 4
        dot.layer?.backgroundColor = NSColor.systemOrange.cgColor
        dot.translatesAutoresizingMaskIntoConstraints = false
        self.headerStatusDot = dot

        let statusLbl = NSTextField(labelWithString: "Menyiapkan LiteRT-LM...")
        statusLbl.font = .systemFont(ofSize: 12, weight: .medium)
        statusLbl.textColor = .secondaryLabelColor
        statusLbl.maximumNumberOfLines = 1
        statusLbl.lineBreakMode = .byTruncatingTail
        statusLbl.translatesAutoresizingMaskIntoConstraints = false
        self.headerStatusLabel = statusLbl

        statusCapsule.addSubview(dot)
        statusCapsule.addSubview(statusLbl)
        NSLayoutConstraint.activate([
            statusCapsule.heightAnchor.constraint(equalToConstant: 28),
            dot.widthAnchor.constraint(equalToConstant: 8),
            dot.heightAnchor.constraint(equalToConstant: 8),
            dot.leadingAnchor.constraint(equalTo: statusCapsule.leadingAnchor, constant: 10),
            dot.centerYAnchor.constraint(equalTo: statusCapsule.centerYAnchor),
            statusLbl.leadingAnchor.constraint(equalTo: dot.trailingAnchor, constant: 7),
            statusLbl.trailingAnchor.constraint(equalTo: statusCapsule.trailingAnchor, constant: -11),
            statusLbl.centerYAnchor.constraint(equalTo: statusCapsule.centerYAnchor),
        ])

        // Center Brand Pill (auto-adapts visibility on narrower window widths)
        let centerBadge = LiquidGlassSurfaceView(
            cornerRadius: 14,
            material: .hudWindow,
            blendingMode: .withinWindow,
            borderAlpha: 0.16
        )
        centerBadge.translatesAutoresizingMaskIntoConstraints = false
        self.headerCenterBadge = centerBadge

        let brandText = NSTextField(labelWithString: "✦ EduVis Chrome On-Device AI Studio")
        brandText.font = .systemFont(ofSize: 12, weight: .semibold)
        brandText.textColor = .labelColor
        brandText.translatesAutoresizingMaskIntoConstraints = false
        centerBadge.addSubview(brandText)
        NSLayoutConstraint.activate([
            centerBadge.heightAnchor.constraint(equalToConstant: 28),
            brandText.leadingAnchor.constraint(equalTo: centerBadge.leadingAnchor, constant: 12),
            brandText.trailingAnchor.constraint(equalTo: centerBadge.trailingAnchor, constant: -12),
            brandText.centerYAnchor.constraint(equalTo: centerBadge.centerYAnchor),
        ])

        // Keep primary actions distinct from the compact utility controls.
        let rightStack = NSStackView()
        rightStack.orientation = .horizontal
        rightStack.alignment = .centerY
        rightStack.spacing = 10
        rightStack.translatesAutoresizingMaskIntoConstraints = false

        let quickAskBtn = GlassPillButton(
            title: "Quick Ask",
            symbolName: "sparkles",
            style: .subtle,
            target: self,
            action: #selector(openQuickAskPanel)
        )
        quickAskBtn.toolTip = "Quick Ask Floating HUD (⌘⇧K)"
        self.headerQuickAskBtn = quickAskBtn

        let printBtn = GlassPillButton(
            title: "Cetak PDF",
            symbolName: "printer",
            style: .subtle,
            target: self,
            action: #selector(printChatAsPDF)
        )
        printBtn.toolTip = "Cetak / Simpan percakapan sebagai PDF (⌘P)"

        let captureBtn = GlassPillButton(
            title: "",
            symbolName: "viewfinder",
            style: .subtle,
            target: self,
            action: #selector(captureScreenToVision)
        )
        captureBtn.toolTip = "Tangkap Area Layar → Gemma 4 Vision (⌘⇧S)"
        let utilityStack = NSStackView()
        utilityStack.orientation = .horizontal
        utilityStack.alignment = .centerY
        utilityStack.spacing = 4

        let reloadBtn = GlassPillButton(
            title: "",
            symbolName: "arrow.clockwise",
            style: .subtle,
            target: self,
            action: #selector(reloadWebView)
        )
        reloadBtn.toolTip = "Muat Ulang (⌘R)"
        utilityStack.addArrangedSubview(captureBtn)
        utilityStack.addArrangedSubview(reloadBtn)

        let textSizeBtn = GlassPillButton(
            title: "",
            symbolName: "textformat.size",
            style: .subtle,
            target: self,
            action: #selector(toggleConversationFontSizePopover)
        )
        textSizeBtn.toolTip = "Ubah ukuran teks percakapan"
        self.headerTextSizeButton = textSizeBtn
        utilityStack.addArrangedSubview(textSizeBtn)

        let shareBtn = GlassPillButton(
            title: "Bagikan LAN",
            symbolName: "qrcode",
            style: .accent,
            target: self,
            action: #selector(openLanSharePanel)
        )
        shareBtn.toolTip = "Bagikan ke HP/Tablet via Wi-Fi & QR Code (⌘L)"

        quickAskBtn.setContentHuggingPriority(.required, for: .horizontal)
        printBtn.setContentHuggingPriority(.required, for: .horizontal)
        shareBtn.setContentHuggingPriority(.required, for: .horizontal)
        rightStack.addArrangedSubview(quickAskBtn)
        rightStack.addArrangedSubview(printBtn)
        rightStack.addArrangedSubview(utilityStack)
        rightStack.addArrangedSubview(shareBtn)
        rightStack.heightAnchor.constraint(equalToConstant: 28).isActive = true

        self.toolbarStatusView = statusCapsule
        self.toolbarBrandView = centerBadge
        self.toolbarActionsView = rightStack

        let toolbar = NSToolbar(identifier: "LiteRTStudioMainToolbar")
        toolbar.delegate = self
        toolbar.allowsUserCustomization = false
        toolbar.autosavesConfiguration = false
        toolbar.showsBaselineSeparator = false
        toolbar.displayMode = .iconOnly
        win.toolbar = toolbar

        // 2. WKWebView Content Surface
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "litertNative")
        let printShimScript = WKUserScript(
            source: """
            (() => {
              const bridge = window.webkit?.messageHandlers?.litertNative;
              if (bridge) {
                window.print = () => bridge.postMessage({ action: 'printPdf' });
              }
            })();
            """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(printShimScript)

        let wv = WKWebView(frame: .zero, configuration: config)
        wv.translatesAutoresizingMaskIntoConstraints = false
        wv.uiDelegate = self
        wv.navigationDelegate = self
        wv.allowsMagnification = true
        wv.setValue(false, forKey: "drawsBackground")
        self.webView = wv

        root.addSubview(titlebarGlass)
        root.addSubview(wv)

        NSLayoutConstraint.activate([
            titlebarGlass.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            titlebarGlass.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            titlebarGlass.topAnchor.constraint(equalTo: root.topAnchor),
            titlebarGlass.bottomAnchor.constraint(equalTo: root.bottomAnchor),

            wv.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            wv.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            wv.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor),
            wv.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        ])

        // 3. Liquid Glass Breathing Startup Splash
        let splash = buildLiquidGlassSplashView()
        splash.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(splash)
        NSLayoutConstraint.activate([
            splash.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            splash.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            splash.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor),
            splash.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        ])
        self.splashView = splash

        win.contentView = root
        win.makeKeyAndOrderFront(nil)
        self.window = win
        updateAdaptiveTitlebarLayout(width: win.frame.width)
    }

    // MARK: - NSToolbarDelegate

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [
            MainToolbarItemID.status,
            .flexibleSpace,
            MainToolbarItemID.brand,
            .flexibleSpace,
            MainToolbarItemID.actions,
        ]
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarDefaultItemIdentifiers(toolbar)
    }

    func toolbar(
        _ toolbar: NSToolbar,
        itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
        willBeInsertedIntoToolbar flag: Bool
    ) -> NSToolbarItem? {
        let item = NSToolbarItem(itemIdentifier: itemIdentifier)
        item.isBordered = false
        switch itemIdentifier {
        case MainToolbarItemID.status:
            item.view = toolbarStatusView
            item.label = "Status"
        case MainToolbarItemID.brand:
            item.view = toolbarBrandView
            item.label = "EduVis Chrome On-Device AI Studio"
        case MainToolbarItemID.actions:
            item.view = toolbarActionsView
            item.label = "Aksi"
        default:
            return nil
        }
        return item
    }

    func windowDidResize(_ notification: Notification) {
        updateAdaptiveTitlebarLayout(width: window.frame.width)
    }

    private func updateAdaptiveTitlebarLayout(width: CGFloat) {
        // macOS native title remains the primary identity; hide the duplicated brand pill.
        headerCenterBadge?.isHidden = true
    }

    private func buildLiquidGlassSplashView() -> NSVisualEffectView {
        let splash = NSVisualEffectView()
        splash.material = .underWindowBackground
        splash.blendingMode = .behindWindow
        splash.state = .followsWindowActiveState

        let glow = AmbientGlowBackdropView()
        glow.translatesAutoresizingMaskIntoConstraints = false
        splash.addSubview(glow)

        let shadowHost = GlassShadowContainerView(cornerRadius: 28)
        shadowHost.translatesAutoresizingMaskIntoConstraints = false

        let card = LiquidGlassSurfaceView(
            cornerRadius: 28,
            material: .hudWindow,
            blendingMode: .withinWindow,
            borderAlpha: 0.24
        )
        card.translatesAutoresizingMaskIntoConstraints = false
        shadowHost.addSubview(card)

        // Glowing EduVis emblem using the generated app icon
        let emblemShadow = NSView()
        emblemShadow.wantsLayer = true
        emblemShadow.translatesAutoresizingMaskIntoConstraints = false
        emblemShadow.layer?.shadowColor = NSColor(calibratedRed: 0.04, green: 0.52, blue: 1.0, alpha: 1.0).cgColor
        emblemShadow.layer?.shadowOpacity = 0.34
        emblemShadow.layer?.shadowRadius = 18
        emblemShadow.layer?.shadowOffset = CGSize(width: 0, height: -6)
        emblemShadow.layer?.shadowPath = CGPath(
            roundedRect: CGRect(x: 0, y: 0, width: 72, height: 72),
            cornerWidth: 20,
            cornerHeight: 20,
            transform: nil
        )

        let emblem = NSView()
        emblem.wantsLayer = true
        emblem.translatesAutoresizingMaskIntoConstraints = false
        emblem.layer?.cornerRadius = 20
        emblem.layer?.cornerCurve = .continuous
        emblem.layer?.masksToBounds = true
        emblem.layer?.borderWidth = 1.0
        emblem.layer?.borderColor = NSColor.white.withAlphaComponent(0.36).cgColor

        let emblemImage = NSImageView()
        emblemImage.translatesAutoresizingMaskIntoConstraints = false
        emblemImage.imageScaling = .scaleProportionallyUpOrDown
        emblemImage.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        emblemImage.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        if let iconURL = Bundle.main.url(forResource: "LiteRTStudio", withExtension: "icns"),
           let icon = NSImage(contentsOf: iconURL) {
            icon.size = NSSize(width: 72, height: 72)
            emblemImage.image = icon
        } else {
            let fallback = NSImage(named: NSImage.applicationIconName)
            fallback?.size = NSSize(width: 72, height: 72)
            emblemImage.image = fallback
        }
        emblem.addSubview(emblemImage)
        emblemShadow.addSubview(emblem)

        let titleLbl = NSTextField(labelWithString: "")
        titleLbl.attributedStringValue = NSAttributedString(
            string: "EduVis Chrome On-Device AI Studio",
            attributes: [
                .font: NSFont.systemFont(ofSize: 23, weight: .bold),
                .foregroundColor: NSColor.labelColor,
                .kern: -0.4,
            ]
        )

        let subLbl = NSTextField(labelWithString: "Local AI · Generative UI · Vision & Gemini Live")
        subLbl.font = .systemFont(ofSize: 12.5, weight: .medium)
        subLbl.textColor = .secondaryLabelColor

        let trackView = SplashProgressTrackView()
        trackView.translatesAutoresizingMaskIntoConstraints = false
        self.splashTrackView = trackView

        let spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.controlSize = .mini
        spinner.startAnimation(nil)
        self.splashProgress = spinner

        let statusPill = LiquidGlassSurfaceView(
            cornerRadius: 15,
            material: .popover,
            blendingMode: .withinWindow,
            borderAlpha: 0.16
        )
        statusPill.translatesAutoresizingMaskIntoConstraints = false

        let statusLbl = NSTextField(labelWithString: "Menyiapkan LiteRT-LM & workspace lokal...")
        statusLbl.font = .systemFont(ofSize: 11.5, weight: .medium)
        statusLbl.textColor = .secondaryLabelColor
        statusLbl.lineBreakMode = .byTruncatingTail
        statusLbl.maximumNumberOfLines = 1
        statusLbl.translatesAutoresizingMaskIntoConstraints = false
        self.splashStatusLabel = statusLbl

        let pillRow = NSStackView(views: [spinner, statusLbl])
        pillRow.orientation = .horizontal
        pillRow.alignment = .centerY
        pillRow.spacing = 7
        pillRow.translatesAutoresizingMaskIntoConstraints = false
        statusPill.addSubview(pillRow)

        let stack = NSStackView(views: [emblemShadow, titleLbl, subLbl, trackView, statusPill])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 12
        stack.setCustomSpacing(16, after: emblemShadow)
        stack.setCustomSpacing(4, after: titleLbl)
        stack.setCustomSpacing(20, after: subLbl)
        stack.setCustomSpacing(16, after: trackView)
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)
        splash.addSubview(shadowHost)

        NSLayoutConstraint.activate([
            glow.leadingAnchor.constraint(equalTo: splash.leadingAnchor),
            glow.trailingAnchor.constraint(equalTo: splash.trailingAnchor),
            glow.topAnchor.constraint(equalTo: splash.topAnchor),
            glow.bottomAnchor.constraint(equalTo: splash.bottomAnchor),

            emblemShadow.widthAnchor.constraint(equalToConstant: 72),
            emblemShadow.heightAnchor.constraint(equalToConstant: 72),
            emblem.leadingAnchor.constraint(equalTo: emblemShadow.leadingAnchor),
            emblem.trailingAnchor.constraint(equalTo: emblemShadow.trailingAnchor),
            emblem.topAnchor.constraint(equalTo: emblemShadow.topAnchor),
            emblem.bottomAnchor.constraint(equalTo: emblemShadow.bottomAnchor),
            emblemImage.leadingAnchor.constraint(equalTo: emblem.leadingAnchor),
            emblemImage.trailingAnchor.constraint(equalTo: emblem.trailingAnchor),
            emblemImage.topAnchor.constraint(equalTo: emblem.topAnchor),
            emblemImage.bottomAnchor.constraint(equalTo: emblem.bottomAnchor),

            trackView.widthAnchor.constraint(equalToConstant: 236),
            trackView.heightAnchor.constraint(equalToConstant: 4),

            statusPill.heightAnchor.constraint(equalToConstant: 30),
            statusPill.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
            pillRow.leadingAnchor.constraint(equalTo: statusPill.leadingAnchor, constant: 12),
            pillRow.trailingAnchor.constraint(equalTo: statusPill.trailingAnchor, constant: -14),
            pillRow.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),

            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 40),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -40),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 38),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -32),

            card.leadingAnchor.constraint(equalTo: shadowHost.leadingAnchor),
            card.trailingAnchor.constraint(equalTo: shadowHost.trailingAnchor),
            card.topAnchor.constraint(equalTo: shadowHost.topAnchor),
            card.bottomAnchor.constraint(equalTo: shadowHost.bottomAnchor),

            shadowHost.centerXAnchor.constraint(equalTo: splash.centerXAnchor),
            shadowHost.centerYAnchor.constraint(equalTo: splash.centerYAnchor),
            card.widthAnchor.constraint(greaterThanOrEqualToConstant: 420),
        ])

        return splash
    }

    // MARK: - Local Server Lifecycle

    private func startOrAttachLocalServer() {
        if portableBundle && !hasCheckedPortableModels {
            hasCheckedPortableModels = true
            checkPortableModelAvailability { [weak self] result in
                guard let self else { return }
                switch result {
                case .success(true):
                    self.startOrAttachLocalServerAfterModelCheck()
                case .success(false):
                    self.presentPortableModelSetup()
                case .failure(let error):
                    self.presentError(
                        title: "Model LiteRT-LM tidak dapat diperiksa",
                        message: error.localizedDescription
                    )
                    self.startOrAttachLocalServerAfterModelCheck()
                }
            }
            return
        }
        startOrAttachLocalServerAfterModelCheck()
    }

    private func startOrAttachLocalServerAfterModelCheck() {
        probeWebReady { [weak self] ready in
            guard let self else { return }
            if ready {
                self.probeLiteRTReady { online in
                    if !online {
                        _ = self.spawnLocalLauncher(backendOnly: true)
                    }
                    self.onBackendReady()
                }
            } else {
                _ = self.spawnLocalLauncher()
                self.startReadinessPolling()
            }
        }
    }

    private func checkPortableModelAvailability(completion: @escaping (Result<Bool, Error>) -> Void) {
        runPortableLitertCommand(["list"]) { result in
            completion(result.flatMap { output in
                let lines = output.components(separatedBy: .newlines)
                guard let headerIndex = lines.firstIndex(where: { $0.contains("MODIFIED") }) else {
                    return .failure(NSError(
                        domain: "LiteRTStudio",
                        code: 1,
                        userInfo: [NSLocalizedDescriptionKey: "Respons perintah list LiteRT-LM tidak dikenali."]
                    ))
                }
                let hasModel = lines.dropFirst(headerIndex + 1).contains {
                    !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                }
                return .success(hasModel)
            })
        }
    }

    private func runPortableLitertCommand(
        _ arguments: [String],
        completion: @escaping (Result<String, Error>) -> Void
    ) {
        let executable = resourcesDir.appendingPathComponent("bin/litert-lm").path
        DispatchQueue.global(qos: .userInitiated).async {
            let process = Process()
            let outputPipe = Pipe()
            process.executableURL = URL(fileURLWithPath: executable)
            process.arguments = arguments
            process.standardOutput = outputPipe
            process.standardError = outputPipe

            do {
                try process.run()
                let outputData = outputPipe.fileHandleForReading.readDataToEndOfFile()
                process.waitUntilExit()
                let output = String(decoding: outputData, as: UTF8.self)
                if process.terminationStatus == 0 {
                    DispatchQueue.main.async {
                        completion(.success(output))
                    }
                } else {
                    let detail = output.trimmingCharacters(in: .whitespacesAndNewlines)
                    let error = NSError(
                        domain: "LiteRTStudio",
                        code: Int(process.terminationStatus),
                        userInfo: [
                            NSLocalizedDescriptionKey: detail.isEmpty
                                ? "Perintah LiteRT-LM gagal."
                                : String(detail.prefix(2000))
                        ]
                    )
                    DispatchQueue.main.async {
                        completion(.failure(error))
                    }
                }
            } catch {
                DispatchQueue.main.async {
                    completion(.failure(error))
                }
            }
        }
    }

    private func presentPortableModelSetup() {
        let alert = NSAlert()
        alert.messageText = "Impor model LiteRT-LM"
        alert.informativeText =
            "Belum ada model yang tersedia. Impor file .litertlm atau unduh model dari repositori Hugging Face."
        alert.addButton(withTitle: "Pilih File Model...")
        alert.addButton(withTitle: "Unduh dari Hugging Face...")
        alert.addButton(withTitle: "Lanjut Tanpa Model")
        switch alert.runModal() {
        case .alertFirstButtonReturn:
            chooseLocalModelToImport()
        case .alertSecondButtonReturn:
            promptForHuggingFaceModel()
        default:
            startOrAttachLocalServerAfterModelCheck()
        }
    }

    @objc private func importModelFromMenu() {
        chooseLocalModelToImport()
    }

    private func chooseLocalModelToImport() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "litertlm") ?? .item]
        panel.allowsOtherFileTypes = false
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.message = "Pilih file model LiteRT-LM (.litertlm)"
        guard panel.runModal() == .OK, let modelURL = panel.url else {
            startOrAttachLocalServerAfterModelCheck()
            return
        }
        beginPortableModelImport(["import", modelURL.path])
    }

    private func promptForHuggingFaceModel() {
        let repositoryField = NSTextField(string: "")
        repositoryField.placeholderString = "contoh: google/gemma-3-1b-it"
        let filenameField = NSTextField(string: "model.litertlm")
        filenameField.placeholderString = "Nama file model .litertlm"
        let fields = NSStackView(views: [repositoryField, filenameField])
        fields.orientation = .vertical
        fields.spacing = 8
        fields.frame = NSRect(x: 0, y: 0, width: 320, height: 54)

        let alert = NSAlert()
        alert.messageText = "Unduh model dari Hugging Face"
        alert.informativeText = "Masukkan repository ID dan nama file model .litertlm."
        alert.accessoryView = fields
        alert.addButton(withTitle: "Unduh")
        alert.addButton(withTitle: "Batal")
        guard alert.runModal() == .alertFirstButtonReturn else {
            startOrAttachLocalServerAfterModelCheck()
            return
        }

        let repository = repositoryField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let filename = filenameField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !repository.isEmpty,
              !filename.isEmpty,
              URL(fileURLWithPath: filename).lastPathComponent == filename,
              filename.hasSuffix(".litertlm")
        else {
            presentError(
                title: "Informasi model tidak valid",
                message: "Isi repository ID dan nama file .litertlm yang valid."
            )
            startOrAttachLocalServerAfterModelCheck()
            return
        }
        beginPortableModelImport([
            "import",
            "--from-huggingface-repo",
            repository,
            filename,
        ])
    }

    private func beginPortableModelImport(_ arguments: [String]) {
        splashStatusLabel.stringValue = "Mengimpor model LiteRT-LM..."
        runPortableLitertCommand(arguments) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success:
                self.presentError(
                    title: "Model berhasil diimpor",
                    message: "Model LiteRT-LM siap digunakan."
                )
                self.startOrAttachLocalServerAfterModelCheck()
            case .failure(let error):
                self.presentError(
                    title: "Impor model gagal",
                    message: error.localizedDescription
                )
                self.startOrAttachLocalServerAfterModelCheck()
            }
        }
    }

    private func presentError(title: String, message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.runModal()
    }

    @discardableResult
    private func spawnLocalLauncher(backendOnly: Bool = false) -> Bool {
        let scriptPath = URL(fileURLWithPath: projectDir)
            .appendingPathComponent("scripts/start_local.py").path
        guard FileManager.default.fileExists(atPath: scriptPath) else {
            splashStatusLabel.stringValue = "Skrip launcher tidak ditemukan di \(scriptPath)"
            return false
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: pythonExec)
        var args = backendOnly
            ? [scriptPath, "--backend-only"]
            : [scriptPath, "--share", "--port", String(webPort), "--https-port", String(httpsPort)]
        if !backendOnly {
            let buildIdPath = URL(fileURLWithPath: projectDir).appendingPathComponent(".next/BUILD_ID").path
            if FileManager.default.fileExists(atPath: buildIdPath) {
                args.append("--prod")
            }
            if portableBundle {
                args.append("--allow-missing-model")
            }
        }
        proc.arguments = args
        proc.currentDirectoryURL = URL(fileURLWithPath: projectDir)

        var env = ProcessInfo.processInfo.environment
        if portableBundle {
            let appSupport = FileManager.default
                .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("EduVis Chrome On-Device AI Studio", isDirectory: true)
            do {
                try FileManager.default.createDirectory(
                    at: appSupport,
                    withIntermediateDirectories: true
                )
            } catch {
                splashStatusLabel.stringValue =
                    "Folder data aplikasi tidak dapat dibuat: \(error.localizedDescription)"
                return false
            }

            let nodePath = resourcesDir.appendingPathComponent("runtime/node/bin/node").path
            let litertPath = resourcesDir.appendingPathComponent("bin/litert-lm").path
            let python314Home = frameworksDir
                .appendingPathComponent("Python.framework/Versions/3.14").path
            let python311Home = frameworksDir
                .appendingPathComponent("Python311.framework/Versions/3.11").path
            let python311Path = "\(python311Home)/bin/python3.11"
            let python314SitePackages = "\(python314Home)/lib/python3.14/site-packages"
            let ttsDataDir = appSupport.appendingPathComponent("tts_engine", isDirectory: true)
            let python311SitePackages =
                ttsDataDir.appendingPathComponent(".venv_tts/lib/python3.11/site-packages").path
            let ttsPython = ttsDataDir
                .appendingPathComponent(".venv_tts/bin/python3").path
            let requiredPaths = [
                nodePath,
                litertPath,
                python311Path,
                "\(projectDir)/server.js",
            ]
            guard requiredPaths.allSatisfy({ FileManager.default.isExecutableFile(atPath: $0) || FileManager.default.fileExists(atPath: $0) }) else {
                splashStatusLabel.stringValue =
                    "Runtime paket tidak lengkap. Instal ulang EduVis Chrome On-Device AI Studio."
                return false
            }

            env["LITERTLM_EXECUTABLE"] = litertPath
            env["LITERT_NODE_EXECUTABLE"] = nodePath
            env["LITERT_NEXT_SERVER"] = "\(projectDir)/server.js"
            env["LITERT_DATA_DIR"] = appSupport.path
            env["LITERT_DB_PATH"] = appSupport.appendingPathComponent("litert-openui.db").path
            env["LITERT_TTS_DATA_DIR"] = ttsDataDir.path
            env["LITERT_TTS_REQUIREMENTS_FILE"] = "\(projectDir)/tts_engine/requirements-live.txt"
            env["LITERT_TTS_BOOTSTRAP_PYTHON"] = python311Path
            env["LITERT_TTS_PYTHON"] = ttsPython
            env["LITERT_TTS_PYTHONHOME"] = python311Home
            env["LITERT_TTS_PYTHONPATH"] = python311SitePackages
            env["PYTHONHOME"] = python314Home
            env["PYTHONPATH"] = python314SitePackages
            env["PATH"] = "\(resourcesDir.path)/bin:\(resourcesDir.path)/runtime/node/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        } else {
            let extraPaths = "/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/3.14/bin"
            env["PATH"] = "\(extraPaths):\(env["PATH"] ?? "/usr/bin:/bin")"
        }
        env["LITERT_NETWORK_SHARE"] = "1"
        proc.environment = env

        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            guard let line = String(data: data, encoding: .utf8) else { return }
            let clean = line
                .split(separator: "\n")
                .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
                .last(where: { !$0.isEmpty })
            if let clean, let friendly = Self.formatSplashStatus(clean) {
                DispatchQueue.main.async {
                    self?.splashStatusLabel?.stringValue = friendly
                }
            }
        }

        do {
            try proc.run()
            self.backendProcess = proc
            self.hasManagedLauncher = true
            self.backendOnlyLauncher = backendOnly
            return true
        } catch {
            splashStatusLabel.stringValue = "Gagal memulai launcher: \(error.localizedDescription)"
            serviceLauncherLabel?.stringValue = "Gagal memulai: \(error.localizedDescription)"
            serviceRestartButton?.isEnabled = hasManagedLauncher
            return false
        }
    }

    nonisolated private static func formatSplashStatus(_ raw: String) -> String? {
        let lower = raw.lowercased()
        if lower.contains("litert-lm") || lower.contains("litert_lm") {
            return "Menghubungkan engine LiteRT-LM..."
        }
        if lower.contains("https") || lower.contains("3444") {
            return "Mengaktifkan proxy HTTPS LAN..."
        }
        if lower.contains("next.js") || lower.contains("next start") || lower.contains("next dev") || lower.contains("menjalankan litert studio") {
            return "Menyalakan server workspace..."
        }
        if lower.contains("ready in") || lower.contains("local:") || lower.contains("network:") {
            return "Memuat antarmuka EduVis Chrome On-Device AI Studio..."
        }
        if lower.contains("error") || lower.contains("gagal") || lower.contains("exception") {
            return raw
        }
        return nil
    }

    private func probeLiteRTReady(completion: @escaping @MainActor (Bool) -> Void) {
        guard let url = URL(string: "http://127.0.0.1:\(webPort)/api/chat") else {
            completion(false)
            return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 2
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let online: Bool
            if (response as? HTTPURLResponse)?.statusCode == 200,
               let data,
               let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                online = payload["online"] as? Bool == true
            } else {
                online = false
            }
            Task { @MainActor in completion(online) }
        }.resume()
    }

    private func startReadinessPolling() {
        readinessTimer?.invalidate()
        readinessTimer = Timer.scheduledTimer(withTimeInterval: 0.7, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.probeWebReady { ready in
                    if ready {
                        self.onBackendReady()
                    }
                }
            }
        }
    }

    private func probeWebReady(completion: @escaping @MainActor (Bool) -> Void) {
        guard let url = URL(string: "http://127.0.0.1:\(webPort)/api/network") else {
            completion(false)
            return
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { data, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            var httpsActive = false
            if ok, let data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let active = json["httpsActive"] as? Bool {
                httpsActive = active
            }
            Task { @MainActor in
                if ok {
                    self.lanHttpsAvailable = httpsActive
                }
                completion(ok)
            }
        }.resume()
    }

    private func onBackendReady() {
        readinessTimer?.invalidate()
        readinessTimer = nil
        if !hasLoadedMainApp {
            hasLoadedMainApp = true
            if let host = localURL.host,
               let cookie = HTTPCookie(properties: [
                    .name: "litert_native_admin",
                    .value: "1",
                    .domain: host,
                    .path: "/",
               ]) {
                webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak self] in
                    Task { @MainActor [weak self] in
                        self?.loadMainAppFresh()
                    }
                }
            } else {
                loadMainAppFresh()
            }
        }
        headerStatusDot?.layer?.backgroundColor = NSColor.systemGreen.cgColor
        let ips = discoverLocalIPv4Addresses()
        if let primary = ips.first {
            let scheme = lanHttpsAvailable ? "https" : "http"
            let port = lanHttpsAvailable ? httpsPort : webPort
            headerStatusLabel?.stringValue = lanHttpsAvailable ? "Aktif · HTTPS LAN" : "Aktif · LAN"
            headerStatusLabel?.toolTip = "Server aktif · \(scheme)://\(primary.ip):\(port)"
        } else {
            headerStatusLabel?.stringValue = "Aktif · Lokal"
            headerStatusLabel?.toolTip = "Server aktif · http://127.0.0.1:\(webPort)"
        }
        if serviceStatusPanel?.isVisible == true {
            refreshServiceStatus()
        }
        updateStatusMenu(serverRunning: true)
        ensureChromeHostIfNeeded()
    }

    private func findChromeAppPath() -> String? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = [
            "/Applications/Google Chrome Dev.app",
            "/Applications/Google Chrome.app",
            "/Applications/Google Chrome Canary.app",
            "\(home)/Applications/Google Chrome Dev.app",
            "\(home)/Applications/Google Chrome.app",
            "\(home)/Applications/Google Chrome Canary.app",
        ]
        return candidates.first { FileManager.default.fileExists(atPath: $0) }
    }

    private func launchChromeHost(background: Bool) {
        guard let chromeApp = findChromeAppPath() else { return }
        let aiFeatures = [
            "OptimizationGuideOnDeviceModel:compatible_on_device_performance_classes/*",
            "OptimizationGuideManifestBroker",
            "OnDeviceModelConversationBackend",
            "PromptAPIForGeminiNano",
            "PromptAPIMultimodalInput",
            "AIPromptAPIParams",
            "AIPromptAPIThinkingMode",
            "AIPromptAPIToolUse",
            "AISummarizationAPI",
            "AIWriterAPI",
            "AIRewriterAPI",
            "AIProofreadingAPI",
            "Gemma4ForBuiltInAI",
            "EnableWebGPU",
        ].joined(separator: ",")

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        var args: [String] = []
        if background {
            args.append("-g")
        }
        args.append(contentsOf: [
            "-a", chromeApp,
            "http://127.0.0.1:\(webPort)",
            "--args",
            "--enable-features=\(aiFeatures)",
            "--optimization-guide-on-device-model-execution-eval=1",
            "--enable-unsafe-webgpu",
            "--ignore-gpu-blocklist",
        ])
        proc.arguments = args
        try? proc.run()
    }

    private func ensureChromeHostIfNeeded() {
        guard !hasAutoLaunchedChromeHost else { return }
        hasAutoLaunchedChromeHost = true
        guard let url = URL(string: "http://127.0.0.1:\(webPort)/api/lan-relay?role=status") else { return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 1.5
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            let online: Bool
            if (response as? HTTPURLResponse)?.statusCode == 200,
               let data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                online = json["online"] as? Bool == true
            } else {
                online = false
            }
            if !online {
                Task { @MainActor [weak self] in
                    self?.launchChromeHost(background: true)
                }
            }
        }.resume()
    }

    @objc private func openChromeHostForRelay() {
        launchChromeHost(background: false)
    }

    private func terminateManagedBackend() {
        hasAutoLaunchedChromeHost = false
        guard let proc = backendProcess else { return }
        if !proc.isRunning {
            backendProcess = nil
            updateStatusMenu(serverRunning: false)
            return
        }
        proc.terminate()
        // The launcher may need up to 15 seconds each to stop Next.js and LiteRT-LM.
        let deadline = Date().addingTimeInterval(35.0)
        while proc.isRunning && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.05)
        }
        if proc.isRunning {
            kill(proc.processIdentifier, SIGKILL)
        }
        backendProcess = nil
        updateStatusMenu(serverRunning: false)
    }

    // MARK: - Native Service Status

    @objc private func openServiceStatusPanel() {
        if serviceStatusPanel == nil {
            buildServiceStatusPanel()
        }
        serviceStatusPanel?.center()
        serviceStatusPanel?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        serviceRefreshTimer?.invalidate()
        serviceRefreshTimer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.refreshServiceStatus()
            }
        }
        refreshServiceStatus()
    }

    private func buildServiceStatusPanel() {
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 400),
            styleMask: [.titled, .closable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.title = "Status Layanan EduVis Chrome On-Device AI Studio"
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.isReleasedWhenClosed = false
        panel.delegate = self

        let background = NSVisualEffectView()
        background.material = .hudWindow
        background.blendingMode = .behindWindow
        background.state = .active
        background.translatesAutoresizingMaskIntoConstraints = false

        let heading = NSTextField(labelWithString: "Status Layanan")
        heading.font = .systemFont(ofSize: 20, weight: .semibold)
        let subtitle = NSTextField(labelWithString: "Kondisi server lokal, berbagi LAN, dan runtime aplikasi.")
        subtitle.font = .systemFont(ofSize: 12)
        subtitle.textColor = .secondaryLabelColor

        let httpLabel = makeServiceStatusValue()
        let httpsLabel = makeServiceStatusValue()
        let launcherLabel = makeServiceStatusValue()
        let networkLabel = makeServiceStatusValue()
        let telemetryLabel = makeServiceStatusValue()
        let modelsLabel = makeServiceStatusValue()
        serviceHTTPLabel = httpLabel
        serviceHTTPSLabel = httpsLabel
        serviceLauncherLabel = launcherLabel
        serviceNetworkLabel = networkLabel
        serviceTelemetryLabel = telemetryLabel
        serviceModelsLabel = modelsLabel

        let rowViews = [
            makeServiceStatusRow("Server HTTP", value: httpLabel),
            makeServiceStatusRow("HTTPS LAN", value: httpsLabel),
            makeServiceStatusRow("Launcher", value: launcherLabel),
            makeServiceStatusRow("Alamat LAN", value: networkLabel),
            makeServiceStatusRow("Runtime", value: telemetryLabel),
            makeServiceStatusRow("Model LiteRT", value: modelsLabel),
        ]
        let rows = NSStackView(views: rowViews)
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = NativeLayout.sectionSpacing

        let updatedLabel = NSTextField(labelWithString: "Belum diperbarui")
        updatedLabel.font = .systemFont(ofSize: 11)
        updatedLabel.textColor = .secondaryLabelColor
        serviceUpdatedLabel = updatedLabel

        let refreshButton = GlassPillButton(
            title: "Perbarui",
            symbolName: "arrow.clockwise",
            style: .subtle,
            target: self,
            action: #selector(refreshServiceStatus)
        )
        let restartButton = GlassPillButton(
            title: "Mulai Ulang",
            symbolName: "arrow.clockwise",
            style: .accent,
            target: self,
            action: #selector(restartManagedServices)
        )
        restartButton.isEnabled = hasManagedLauncher
        serviceRefreshButton = refreshButton
        serviceRestartButton = restartButton

        let buttons = NSStackView(views: [refreshButton, restartButton])
        buttons.orientation = .horizontal
        buttons.alignment = .centerY
        buttons.spacing = NativeLayout.controlSpacing

        let content = NSStackView(views: [heading, subtitle, rows, updatedLabel, buttons])
        content.orientation = .vertical
        content.alignment = .leading
        content.spacing = NativeLayout.sectionSpacing
        content.translatesAutoresizingMaskIntoConstraints = false

        let container = NSView()
        container.addSubview(background)
        container.addSubview(content)
        NSLayoutConstraint.activate([
            background.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            background.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            background.topAnchor.constraint(equalTo: container.topAnchor),
            background.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            content.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: NativeLayout.panelInset),
            content.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -NativeLayout.panelInset),
            content.topAnchor.constraint(equalTo: container.topAnchor, constant: 48),
            content.bottomAnchor.constraint(lessThanOrEqualTo: container.bottomAnchor, constant: -NativeLayout.panelInset),
            rows.widthAnchor.constraint(equalTo: content.widthAnchor),
            buttons.trailingAnchor.constraint(lessThanOrEqualTo: content.trailingAnchor),
        ] + rowViews.map { $0.widthAnchor.constraint(equalTo: rows.widthAnchor) })
        panel.contentView = container
        serviceStatusPanel = panel
    }

    private func makeServiceStatusValue() -> NSTextField {
        let label = NSTextField(labelWithString: "Memeriksa...")
        label.font = .systemFont(ofSize: 12, weight: .medium)
        label.alignment = .right
        label.lineBreakMode = .byTruncatingTail
        label.maximumNumberOfLines = 2
        label.textColor = .secondaryLabelColor
        return label
    }

    private func makeServiceStatusRow(_ title: String, value: NSTextField) -> NSStackView {
        let titleLabel = NSTextField(labelWithString: title)
        titleLabel.font = .systemFont(ofSize: 12)
        titleLabel.textColor = .secondaryLabelColor
        titleLabel.setContentHuggingPriority(.defaultHigh, for: .horizontal)
        value.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let row = NSStackView(views: [titleLabel, value])
        row.orientation = .horizontal
        row.alignment = .centerY
        row.distribution = .fill
        row.spacing = NativeLayout.controlSpacing
        return row
    }

    @objc private func refreshServiceStatus() {
        guard !isRefreshingServices else { return }
        isRefreshingServices = true
        serviceRefreshButton?.isEnabled = false
        serviceHTTPLabel?.stringValue = "Memeriksa..."
        serviceHTTPSLabel?.stringValue = "Memeriksa..."
        serviceLauncherLabel?.stringValue = launcherStatusDescription()
        serviceNetworkLabel?.stringValue = "Memeriksa..."
        serviceTelemetryLabel?.stringValue = "Memeriksa..."
        serviceModelsLabel?.stringValue = "Memeriksa..."

        guard let url = URL(string: "http://127.0.0.1:\(webPort)/api/network") else {
            finishServiceRefresh(error: "Alamat server lokal tidak valid.")
            return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 2.5
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            Task { @MainActor in
                guard let self else { return }
                if let error {
                    self.setServiceValue(self.serviceHTTPLabel, text: "Tidak terhubung · \(error.localizedDescription)", available: false)
                    self.setServiceValue(self.serviceHTTPSLabel, text: "Tidak diketahui (server tidak merespons)", available: false)
                    self.setServiceValue(self.serviceNetworkLabel, text: "Tidak tersedia", available: false)
                    self.setServiceValue(self.serviceTelemetryLabel, text: "Tidak tersedia (server offline)", available: false)
                    self.finishServiceRefresh()
                    return
                }
                guard let httpResponse = response as? HTTPURLResponse else {
                    self.finishServiceRefresh(error: "Respons server tidak valid.")
                    return
                }
                guard httpResponse.statusCode == 200, let data else {
                    let message = "Gagal · HTTP \(httpResponse.statusCode)"
                    self.setServiceValue(self.serviceHTTPLabel, text: message, available: false)
                    self.setServiceValue(self.serviceHTTPSLabel, text: "Tidak diketahui", available: false)
                    self.setServiceValue(self.serviceNetworkLabel, text: "Tidak tersedia", available: false)
                    self.setServiceValue(self.serviceTelemetryLabel, text: "Tidak tersedia", available: false)
                    self.finishServiceRefresh()
                    return
                }
                guard let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let httpsActive = payload["httpsActive"] as? Bool else {
                    self.setServiceValue(self.serviceHTTPLabel, text: "Aktif", available: true)
                    self.setServiceValue(self.serviceHTTPSLabel, text: "Respons status tidak valid", available: false)
                    self.setServiceValue(self.serviceNetworkLabel, text: "Respons status tidak valid", available: false)
                    self.setServiceValue(self.serviceTelemetryLabel, text: "Menunggu data runtime...", available: false)
                    self.finishServiceRefresh(error: "Data status jaringan dari server tidak valid.")
                    return
                }

                self.setServiceValue(self.serviceHTTPLabel, text: "Aktif · 127.0.0.1:\(self.webPort)", available: true)
                self.setServiceValue(
                    self.serviceHTTPSLabel,
                    text: httpsActive ? "Aktif · port \(self.httpsPort)" : "Tidak aktif · port \(self.httpsPort)",
                    available: httpsActive
                )
                self.lanHttpsAvailable = httpsActive
                let addresses = payload["addresses"] as? [[String: Any]] ?? []
                if let address = addresses.first,
                   let ip = address["ip"] as? String {
                    let scheme = httpsActive ? "https" : "http"
                    let port = httpsActive ? self.httpsPort : self.webPort
                    self.setServiceValue(
                        self.serviceNetworkLabel,
                        text: "\(scheme)://\(ip):\(port)",
                        available: true
                    )
                } else {
                    self.setServiceValue(
                        self.serviceNetworkLabel,
                        text: "Tidak ada alamat LAN · http://127.0.0.1:\(self.webPort)",
                        available: false
                    )
                }
                self.refreshSystemTelemetry()
                self.refreshLoadedModels()
            }
        }.resume()
    }

    /// Mengambil daftar model LiteRT-LM yang sedang aktif dari `/api/chat` untuk panel Status Layanan.
    private func refreshLoadedModels() {
        guard let url = URL(string: "http://127.0.0.1:\(webPort)/api/chat") else { return }
        var request = URLRequest(url: url)
        request.timeoutInterval = 3.0
        URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            Task { @MainActor in
                guard let self else { return }
                guard let httpResponse = response as? HTTPURLResponse,
                      httpResponse.statusCode == 200,
                      let data,
                      let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.setServiceValue(self.serviceModelsLabel, text: "Tidak dapat memuat daftar model", available: false)
                    return
                }
                let online = (payload["online"] as? Bool) ?? false
                let models = (payload["models"] as? [String]) ?? []
                if online && !models.isEmpty {
                    let preview = models.prefix(3).joined(separator: ", ")
                    let extra = models.count > 3 ? " (+\(models.count - 3))" : ""
                    self.setServiceValue(
                        self.serviceModelsLabel,
                        text: "\(models.count) aktif · \(preview)\(extra)",
                        available: true
                    )
                } else {
                    self.setServiceValue(self.serviceModelsLabel, text: "LiteRT-LM offline", available: false)
                }
            }
        }.resume()
    }

    private func refreshSystemTelemetry() {
        guard let url = URL(string: "http://127.0.0.1:\(webPort)/api/system") else {
            finishServiceRefresh(error: "Alamat telemetry lokal tidak valid.")
            return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 2.5
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            Task { @MainActor in
                guard let self else { return }
                if let error {
                    self.setServiceValue(
                        self.serviceTelemetryLabel,
                        text: "Tidak tersedia · \(error.localizedDescription)",
                        available: false
                    )
                    self.finishServiceRefresh()
                    return
                }
                guard let httpResponse = response as? HTTPURLResponse,
                      httpResponse.statusCode == 200,
                      let data,
                      let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let usedMemGB = payload["usedMemGB"] as? NSNumber,
                      let totalMemGB = payload["totalMemGB"] as? NSNumber,
                      let memUsedPct = payload["memUsedPct"] as? NSNumber,
                      let dbSizeBytes = payload["dbSizeBytes"] as? NSNumber else {
                    self.setServiceValue(self.serviceTelemetryLabel, text: "Data runtime tidak valid.", available: false)
                    self.finishServiceRefresh(error: "Data telemetry dari server tidak valid.")
                    return
                }
                let dbSizeMB = dbSizeBytes.doubleValue / 1_048_576
                self.setServiceValue(
                    self.serviceTelemetryLabel,
                    text: String(
                        format: "Memori %.1f / %.1f GB (%d%%) · Database %.1f MB",
                        usedMemGB.doubleValue,
                        totalMemGB.doubleValue,
                        memUsedPct.intValue,
                        dbSizeMB
                    ),
                    available: true
                )
                self.finishServiceRefresh()
            }
        }.resume()
    }

    private func launcherStatusDescription() -> String {
        if backendProcess?.isRunning == true {
            return "Berjalan · dikelola EduVis Chrome On-Device AI Studio"
        }
        if hasManagedLauncher {
            return "Berhenti · dikelola EduVis Chrome On-Device AI Studio"
        }
        return "Tidak dikelola oleh aplikasi"
    }

    private func setServiceValue(_ label: NSTextField?, text: String, available: Bool) {
        label?.stringValue = text
        label?.textColor = available ? .systemGreen : .systemOrange
    }

    private func finishServiceRefresh(error: String? = nil) {
        isRefreshingServices = false
        serviceRefreshButton?.isEnabled = true
        serviceRestartButton?.isEnabled = hasManagedLauncher
        serviceLauncherLabel?.stringValue = launcherStatusDescription()
        serviceUpdatedLabel?.stringValue = error.map { "Pembaruan gagal: \($0)" }
            ?? "Diperbarui \(Date().formatted(date: .omitted, time: .standard))"
    }

    @objc private func restartManagedServices() {
        guard hasManagedLauncher else { return }
        readinessTimer?.invalidate()
        readinessTimer = nil
        terminateManagedBackend()
        headerStatusDot?.layer?.backgroundColor = NSColor.systemOrange.cgColor
        headerStatusLabel?.stringValue = "Memulai ulang layanan..."
        setServiceValue(serviceHTTPLabel, text: "Memulai ulang...", available: false)
        setServiceValue(serviceHTTPSLabel, text: "Memeriksa setelah server aktif...", available: false)
        setServiceValue(serviceLauncherLabel, text: "Memulai ulang...", available: false)
        _ = spawnLocalLauncher(backendOnly: backendOnlyLauncher)
        startReadinessPolling()
    }

    // MARK: - WKWebView Delegates

    private func loadMainAppFresh() {
        let cacheTypes: Set<String> = [
            WKWebsiteDataTypeDiskCache,
            WKWebsiteDataTypeMemoryCache,
        ]
        webView.configuration.websiteDataStore.removeData(ofTypes: cacheTypes, modifiedSince: .distantPast) { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                var request = URLRequest(url: self.localURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
                request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
                self.webView.load(request)
            }
        }
    }

    private var hasRetriedMissingStyles = false

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        syncNativeModeHintFromWebView()
        syncNativeThemeFromWebView()
        webView.evaluateJavaScript("document.styleSheets.length") { [weak self] val, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                let count = (val as? NSNumber)?.intValue ?? 0
                if count == 0 && !self.hasRetriedMissingStyles {
                    self.hasRetriedMissingStyles = true
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                        self.loadMainAppFresh()
                    }
                    return
                }
                self.hasRetriedMissingStyles = false
                self.dismissSplashView()
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        didFail navigation: WKNavigation!,
        withError error: Error
    ) {
        dismissSplashView()
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        dismissSplashView()
    }

    private func dismissSplashView() {
        guard !splashView.isHidden else { return }
        splashProgress.stopAnimation(nil)
        splashTrackView?.stopAnimation()
        splashView.alphaValue = 0
        splashView.isHidden = true
    }

    private func syncNativeModeHintFromWebView() {
        let script = """
        (() => {
          const mode = document.querySelector('.ws-segmented__btn--active')?.dataset.mode;
          if (mode) {
            window.webkit?.messageHandlers?.litertNative?.postMessage({ action: 'modeChanged', mode });
          }
        })();
        """
        webView.evaluateJavaScript(script) { _, error in
            if let error {
                NSLog("[EduVis Chrome On-Device AI Studio] Mode hint sync failed: %@", String(describing: error))
            }
        }
    }

    private func syncNativeThemeFromWebView() {
        let script = """
        (() => {
          let preference = 'system';
          try {
            const stored = localStorage.getItem('color-scheme');
            if (stored === 'light' || stored === 'dark') preference = stored;
          } catch (_) {}
          const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
          const resolved = preference === 'system' ? (sysDark ? 'dark' : 'light') : preference;
          window.webkit?.messageHandlers?.litertNative?.postMessage({ action: 'themeChanged', preference, resolved });
        })();
        """
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void
    ) {
        if origin.host == "127.0.0.1" || origin.host == "localhost" {
            decisionHandler(.grant)
        } else {
            decisionHandler(.prompt)
        }
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "EduVis Chrome On-Device AI Studio"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: webView.window ?? window) { _ in
            completionHandler()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "EduVis Chrome On-Device AI Studio"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Batal")
        alert.beginSheetModal(for: webView.window ?? window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor (String?) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "EduVis Chrome On-Device AI Studio"
        alert.informativeText = prompt
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Batal")
        alert.beginSheetModal(for: webView.window ?? window) { response in
            completionHandler(response == .alertFirstButtonReturn ? input.stringValue : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           (scheme == "http" || scheme == "https"),
           url.host != "127.0.0.1",
           url.host != "localhost" {
            NSWorkspace.shared.open(url)
            return nil
        }

        let width = windowFeatures.width?.doubleValue ?? 920
        let height = windowFeatures.height?.doubleValue ?? 680
        let popupWindow = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: max(480, width), height: max(360, height)),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        popupWindow.title = navigationAction.request.url?.lastPathComponent.isEmpty == false
            ? (navigationAction.request.url?.lastPathComponent ?? "EduVis Chrome On-Device AI Studio")
            : "EduVis Chrome On-Device AI Studio"
        popupWindow.isReleasedWhenClosed = false
        let popupWebView = WKWebView(frame: popupWindow.contentView?.bounds ?? .zero, configuration: configuration)
        popupWebView.autoresizingMask = [.width, .height]
        popupWebView.uiDelegate = self
        popupWebView.navigationDelegate = self
        popupWindow.contentView = popupWebView
        popupWindow.center()
        popupWindow.makeKeyAndOrderFront(nil)
        popupWindows.append(popupWindow)
        NotificationCenter.default.addObserver(
            forName: NSWindow.willCloseNotification,
            object: popupWindow,
            queue: .main
        ) { [weak self, weak popupWindow] _ in
            Task { @MainActor [weak self, weak popupWindow] in
                guard let self, let popupWindow else { return }
                self.popupWindows.removeAll { $0 === popupWindow }
            }
        }
        return popupWebView
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
    ) {
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping @MainActor (URL?) -> Void
    ) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.url : nil)
        }
    }

    // MARK: - Liquid Glass LAN Share & QR Code Panel

    @objc private func openLanSharePanel() {
        if lanPanel == nil {
            buildLanSharePanel()
        }
        refreshLanSharePanel()
        lanPanel?.center()
        lanPanel?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func buildLanSharePanel() {
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 580),
            styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.title = "Bagikan EduVis Chrome On-Device AI Studio via Wi-Fi / LAN"
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.isReleasedWhenClosed = false
        panel.minSize = NSSize(width: 520, height: 580)

        let bg = NSVisualEffectView()
        bg.material = .hudWindow
        bg.blendingMode = .behindWindow
        bg.state = .active
        bg.translatesAutoresizingMaskIntoConstraints = false

        let glow = AmbientGlowBackdropView()
        glow.translatesAutoresizingMaskIntoConstraints = false

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = NativeLayout.sectionSpacing
        stack.translatesAutoresizingMaskIntoConstraints = false

        let heading = NSTextField(labelWithString: "Pindai QR dari HP, iPad, atau Laptop di Wi-Fi yang Sama")
        heading.font = .systemFont(ofSize: 13.5, weight: .semibold)
        heading.alignment = .center

        let picker = NSPopUpButton(frame: .zero, pullsDown: false)
        picker.target = self
        picker.action = #selector(onLanOptionChanged)
        self.lanAddressPicker = picker

        // Liquid Glass QR Showcase Frame
        let qrGlassCard = LiquidGlassSurfaceView(
            cornerRadius: 22,
            material: .popover,
            blendingMode: .withinWindow,
            borderAlpha: 0.24
        )
        qrGlassCard.translatesAutoresizingMaskIntoConstraints = false

        let qrWhiteTile = NSView()
        qrWhiteTile.wantsLayer = true
        qrWhiteTile.layer?.backgroundColor = NSColor.white.cgColor
        qrWhiteTile.layer?.cornerRadius = 14
        qrWhiteTile.layer?.cornerCurve = .continuous
        qrWhiteTile.translatesAutoresizingMaskIntoConstraints = false

        let qrView = NSImageView()
        qrView.imageScaling = .scaleProportionallyUpOrDown
        qrView.translatesAutoresizingMaskIntoConstraints = false
        qrWhiteTile.addSubview(qrView)
        qrGlassCard.addSubview(qrWhiteTile)
        self.lanQRImageView = qrView

        // Glass URL Pill
        let urlPill = LiquidGlassSurfaceView(
            cornerRadius: 12,
            material: .popover,
            blendingMode: .withinWindow,
            borderAlpha: 0.18
        )
        urlPill.translatesAutoresizingMaskIntoConstraints = false

        let urlField = NSTextField(labelWithString: "")
        urlField.isSelectable = true
        urlField.alignment = .center
        urlField.font = .monospacedSystemFont(ofSize: 12.5, weight: .semibold)
        urlField.translatesAutoresizingMaskIntoConstraints = false
        urlPill.addSubview(urlField)
        self.lanURLField = urlField

        let hint = NSTextField(wrappingLabelWithString: "")
        hint.font = .systemFont(ofSize: 11.5)
        hint.textColor = .secondaryLabelColor
        hint.alignment = .center
        self.lanHintLabel = hint

        let btnRow = NSStackView()
        btnRow.orientation = .horizontal
        btnRow.spacing = NativeLayout.controlSpacing

        let copyBtn = GlassPillButton(
            title: "Salin URL",
            symbolName: "doc.on.doc",
            style: .accent,
            target: self,
            action: #selector(copyLanURL)
        )
        copyBtn.keyEquivalent = "\r"
        self.lanCopyButton = copyBtn

        let openBtn = GlassPillButton(
            title: "Buka di Browser",
            symbolName: "safari",
            style: .subtle,
            target: self,
            action: #selector(openLanURLInBrowser)
        )
        self.lanOpenButton = openBtn

        let refreshBtn = GlassPillButton(
            title: "Segarkan",
            symbolName: "arrow.clockwise",
            style: .subtle,
            target: self,
            action: #selector(refreshLanSharePanel)
        )

        btnRow.addArrangedSubview(copyBtn)
        btnRow.addArrangedSubview(openBtn)
        btnRow.addArrangedSubview(refreshBtn)

        stack.addArrangedSubview(heading)
        stack.addArrangedSubview(picker)
        stack.addArrangedSubview(qrGlassCard)
        stack.addArrangedSubview(urlPill)
        stack.addArrangedSubview(hint)
        stack.addArrangedSubview(btnRow)

        guard let cv = panel.contentView else { return }
        cv.addSubview(bg)
        cv.addSubview(glow)
        cv.addSubview(stack)

        NSLayoutConstraint.activate([
            bg.leadingAnchor.constraint(equalTo: cv.leadingAnchor),
            bg.trailingAnchor.constraint(equalTo: cv.trailingAnchor),
            bg.topAnchor.constraint(equalTo: cv.topAnchor),
            bg.bottomAnchor.constraint(equalTo: cv.bottomAnchor),

            glow.leadingAnchor.constraint(equalTo: cv.leadingAnchor),
            glow.trailingAnchor.constraint(equalTo: cv.trailingAnchor),
            glow.topAnchor.constraint(equalTo: cv.topAnchor),
            glow.bottomAnchor.constraint(equalTo: cv.bottomAnchor),

            qrGlassCard.widthAnchor.constraint(equalToConstant: 248),
            qrGlassCard.heightAnchor.constraint(equalToConstant: 248),
            qrWhiteTile.centerXAnchor.constraint(equalTo: qrGlassCard.centerXAnchor),
            qrWhiteTile.centerYAnchor.constraint(equalTo: qrGlassCard.centerYAnchor),
            qrWhiteTile.widthAnchor.constraint(equalToConstant: 224),
            qrWhiteTile.heightAnchor.constraint(equalToConstant: 224),
            qrView.centerXAnchor.constraint(equalTo: qrWhiteTile.centerXAnchor),
            qrView.centerYAnchor.constraint(equalTo: qrWhiteTile.centerYAnchor),
            qrView.widthAnchor.constraint(equalToConstant: 204),
            qrView.heightAnchor.constraint(equalToConstant: 204),

            urlPill.widthAnchor.constraint(equalToConstant: 440),
            urlPill.heightAnchor.constraint(equalToConstant: 32),
            urlField.leadingAnchor.constraint(equalTo: urlPill.leadingAnchor, constant: 12),
            urlField.trailingAnchor.constraint(equalTo: urlPill.trailingAnchor, constant: -12),
            urlField.centerYAnchor.constraint(equalTo: urlPill.centerYAnchor),

            hint.widthAnchor.constraint(equalToConstant: 460),

            stack.leadingAnchor.constraint(equalTo: cv.leadingAnchor, constant: NativeLayout.panelInset),
            stack.trailingAnchor.constraint(equalTo: cv.trailingAnchor, constant: -NativeLayout.panelInset),
            stack.topAnchor.constraint(equalTo: cv.topAnchor, constant: 38),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: cv.bottomAnchor, constant: -NativeLayout.panelInset),
        ])

        self.lanPanel = panel
    }

    @objc private func refreshLanSharePanel() {
        lanAddresses = discoverLocalIPv4Addresses()
        lanAddressPicker?.removeAllItems()
        if lanAddresses.isEmpty {
            lanAddressPicker?.addItem(withTitle: "127.0.0.1 (Tidak ada Wi-Fi/LAN aktif)")
        } else {
            for addr in lanAddresses {
                lanAddressPicker?.addItem(withTitle: "\(addr.ip) (\(addr.name))")
            }
        }
        probeWebReady { [weak self] _ in
            guard let self else { return }
            self.updateLanQRDisplay()
        }
        updateLanQRDisplay()
    }

    @objc private func onLanOptionChanged() {
        updateLanQRDisplay()
    }

    private func currentSelectedLanURL() -> String {
        let idx = max(0, lanAddressPicker?.indexOfSelectedItem ?? 0)
        let ip = idx < lanAddresses.count ? lanAddresses[idx].ip : "127.0.0.1"
        return "https://\(ip):\(httpsPort)"
    }

    private func updateLanQRDisplay() {
        let urlStr = currentSelectedLanURL()
        let canShare = lanHttpsAvailable && !lanAddresses.isEmpty
        lanURLField?.stringValue = urlStr
        lanQRImageView?.image = canShare ? generateQRImage(for: urlStr, size: 204) : nil
        lanCopyButton?.isEnabled = canShare
        lanOpenButton?.isEnabled = canShare
        if !lanHttpsAvailable {
            lanHintLabel?.stringValue =
                "HTTPS LAN belum aktif. Tutup dan jalankan ulang EduVis Chrome On-Device AI Studio; tautan HTTP tidak ditampilkan agar kamera HP tetap aman."
        } else if lanAddresses.isEmpty {
            lanHintLabel?.stringValue = "Tidak ada alamat Wi-Fi/LAN aktif untuk dibagikan."
        } else {
            lanHintLabel?.stringValue =
                "HTTPS LAN aktif. Chrome Android memerlukan HTTPS untuk kamera; jika diminta, percayai sertifikat lokal."
        }
    }

    @objc private func copyLanURL() {
        guard lanHttpsAvailable, !lanAddresses.isEmpty else {
            updateLanQRDisplay()
            return
        }
        let urlStr = currentSelectedLanURL()
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(urlStr, forType: .string)
        lanHintLabel?.stringValue = "✓ Disalin ke clipboard: \(urlStr)"
    }

    @objc private func openLanURLInBrowser() {
        guard lanHttpsAvailable, !lanAddresses.isEmpty else {
            updateLanQRDisplay()
            return
        }
        if let url = URL(string: currentSelectedLanURL()) {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: - Native JS Bridge, Quick Ask Liquid Glass HUD & Screen Capture

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "litertNative",
              message.frameInfo.isMainFrame,
              (message.frameInfo.securityOrigin.host == "127.0.0.1"
                || message.frameInfo.securityOrigin.host == "localhost"),
              message.frameInfo.securityOrigin.port == webPort,
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else {
            return
        }
        if action == "captureScreen" {
            captureScreenToVision()
        } else if action == "openQuickAsk" {
            openQuickAskPanel()
        } else if action == "modeChanged" || action == "modeHintChanged" {
            guard let mode = body["mode"] as? String else {
                NSLog("[EduVis Chrome On-Device AI Studio] Mode hint update did not include a mode.")
                return
            }
            updateNativeModeHint(mode)
        } else if action == "conversationFontSizeChanged" {
            guard let size = (body["size"] as? NSNumber)?.intValue else {
                NSLog("[EduVis Chrome On-Device AI Studio] Conversation font size update did not include a valid size.")
                return
            }
            updateNativeConversationFontSize(size)
        } else if action == "themeChanged" {
            let preference = body["preference"] as? String ?? "system"
            let resolved = body["resolved"] as? String ?? "dark"
            applyNativeTheme(preference: preference, resolved: resolved)
        } else if action == "resetNativeSession" {
            resetNativeSession()
        } else if action == "printPdf" {
            printChatAsPDF()
        } else if action == "startNativeSpeech" {
            let lang = body["lang"] as? String ?? "id-ID"
            startNativeSpeechRecognition(localeIdentifier: lang)
        } else if action == "stopNativeSpeech" {
            stopNativeSpeechRecognition(autoSubmit: true)
        } else if action == "saveFile" {
            let filename = (body["filename"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let safeName = (filename?.isEmpty == false ? filename! : "unduhan-litert.txt")
                .replacingOccurrences(of: "/", with: "-")
            if let base64 = body["base64"] as? String,
               let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) {
                saveDataWithPanel(data: data, suggestedFilename: safeName)
            } else if let text = body["text"] as? String,
                      let data = text.data(using: .utf8) {
                saveDataWithPanel(data: data, suggestedFilename: safeName)
            }
        }
    }

    private func saveDataWithPanel(data: Data, suggestedFilename: String) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let destURL = panel.url else { return }
            do {
                try data.write(to: destURL, options: .atomic)
            } catch {
                Task { @MainActor [weak self] in
                    self?.presentError(
                        title: "Gagal menyimpan file",
                        message: error.localizedDescription
                    )
                }
            }
        }
    }

    private func emitNativeSpeechEvent(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let jsonStr = String(data: data, encoding: .utf8) else {
            return
        }
        Task { @MainActor [weak self] in
            self?.webView?.evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('litert-native-speech', { detail: \(jsonStr) }));"
            ) { _, _ in }
        }
    }

    private func startNativeSpeechRecognition(localeIdentifier: String) {
        stopNativeSpeechRecognition(autoSubmit: false, emitEnd: false)
        nativeSpeechLatestText = ""
        nativeSpeechStopping = false

        SFSpeechRecognizer.requestAuthorization { [weak self] authStatus in
            guard let self else { return }
            guard authStatus == .authorized else {
                self.emitNativeSpeechEvent([
                    "type": "error",
                    "message": "Izin Speech Recognition macOS belum diberikan. Aktifkan di System Settings > Privacy & Security > Speech Recognition.",
                ])
                return
            }

            AVCaptureDevice.requestAccess(for: .audio) { [weak self] micGranted in
                guard let self else { return }
                guard micGranted else {
                    self.emitNativeSpeechEvent([
                        "type": "error",
                        "message": "Izin mikrofon macOS belum diberikan. Aktifkan di System Settings > Privacy & Security > Microphone.",
                    ])
                    return
                }
                Task { @MainActor [weak self] in
                    self?.beginNativeSpeechPipeline(localeIdentifier: localeIdentifier)
                }
            }
        }
    }

    @MainActor
    private func beginNativeSpeechPipeline(localeIdentifier: String) {
        let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeIdentifier)) ?? SFSpeechRecognizer()
        guard let recognizer, recognizer.isAvailable else {
            emitNativeSpeechEvent([
                "type": "error",
                "message": "Speech Recognition macOS sedang tidak tersedia.",
            ])
            return
        }

        let engine = AVAudioEngine()
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
        }

        let inputNode = engine.inputNode
        let format = inputNode.outputFormat(forBus: 0)
        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
        }

        self.nativeSpeechEngine = engine
        self.nativeSpeechRequest = request

        engine.prepare()
        do {
            try engine.start()
        } catch {
            stopNativeSpeechRecognition(autoSubmit: false, emitEnd: false)
            emitNativeSpeechEvent([
                "type": "error",
                "message": "Gagal menyalakan mikrofon macOS: \(error.localizedDescription)",
            ])
            return
        }

        self.nativeSpeechTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self else { return }
            if let result {
                let transcript = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                Task { @MainActor [weak self] in
                    guard let self, !self.nativeSpeechStopping else { return }
                    if !transcript.isEmpty {
                        self.nativeSpeechLatestText = transcript
                        self.emitNativeSpeechEvent([
                            "type": "transcript",
                            "text": transcript,
                            "isFinal": result.isFinal,
                        ])
                        self.nativeSpeechSilenceTimer?.invalidate()
                        if result.isFinal {
                            self.stopNativeSpeechRecognition(autoSubmit: true)
                        } else {
                            self.nativeSpeechSilenceTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: false) { [weak self] _ in
                                Task { @MainActor [weak self] in
                                    self?.stopNativeSpeechRecognition(autoSubmit: true)
                                }
                            }
                        }
                    } else if result.isFinal {
                        self.stopNativeSpeechRecognition(autoSubmit: true)
                    }
                }
            } else if let error {
                Task { @MainActor [weak self] in
                    guard let self, !self.nativeSpeechStopping else { return }
                    let nsErr = error as NSError
                    // Ignore normal cancellation or no-speech after silence
                    if nsErr.domain == "kAFAssistantErrorDomain" && (nsErr.code == 216 || nsErr.code == 1110) {
                        self.stopNativeSpeechRecognition(autoSubmit: !self.nativeSpeechLatestText.isEmpty)
                    } else {
                        let hadText = !self.nativeSpeechLatestText.isEmpty
                        self.stopNativeSpeechRecognition(autoSubmit: hadText)
                    }
                }
            }
        }
    }

    private func stopNativeSpeechRecognition(autoSubmit: Bool, emitEnd: Bool = true) {
        if nativeSpeechStopping && emitEnd { return }
        nativeSpeechStopping = true
        nativeSpeechSilenceTimer?.invalidate()
        nativeSpeechSilenceTimer = nil

        if let engine = nativeSpeechEngine {
            engine.inputNode.removeTap(onBus: 0)
            if engine.isRunning {
                engine.stop()
            }
        }
        nativeSpeechRequest?.endAudio()
        nativeSpeechTask?.cancel()

        nativeSpeechEngine = nil
        nativeSpeechRequest = nil
        nativeSpeechTask = nil

        let finalText = nativeSpeechLatestText.trimmingCharacters(in: .whitespacesAndNewlines)
        if emitEnd {
            emitNativeSpeechEvent([
                "type": "end",
                "text": finalText,
                "autoSubmit": autoSubmit && !finalText.isEmpty,
            ])
        }
    }

    @objc private func toggleConversationFontSizePopover() {
        guard let button = headerTextSizeButton else { return }
        if let popover = conversationFontSizePopover, popover.isShown {
            popover.performClose(nil)
            return
        }

        let popover = NSPopover()
        popover.behavior = .transient
        popover.contentViewController = makeConversationFontSizeViewController()
        conversationFontSizePopover = popover
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .maxY)
    }

    private func makeConversationFontSizeViewController() -> NSViewController {
        let controller = NSViewController()
        let rootView = NSView(frame: NSRect(x: 0, y: 0, width: 260, height: 74))

        let heading = NSTextField(labelWithString: "Ukuran teks percakapan")
        heading.font = .systemFont(ofSize: 12, weight: .semibold)
        let valueLabel = NSTextField(labelWithString: "\(currentConversationFontSize) px")
        valueLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        valueLabel.textColor = .secondaryLabelColor
        valueLabel.alignment = .right
        self.conversationFontSizeLabel = valueLabel

        let headingRow = NSStackView(views: [heading, valueLabel])
        headingRow.orientation = .horizontal
        headingRow.alignment = .centerY
        headingRow.distribution = .equalSpacing

        let slider = NSSlider(
            value: Double(currentConversationFontSize),
            minValue: 12,
            maxValue: 22,
            target: self,
            action: #selector(conversationFontSizeSliderChanged(_:))
        )
        slider.numberOfTickMarks = 11
        slider.allowsTickMarkValuesOnly = true
        slider.isContinuous = true
        slider.widthAnchor.constraint(equalToConstant: 224).isActive = true
        self.conversationFontSizeSlider = slider

        let content = NSStackView(views: [headingRow, slider])
        content.orientation = .vertical
        content.alignment = .leading
        content.spacing = 12
        content.translatesAutoresizingMaskIntoConstraints = false
        rootView.addSubview(content)
        NSLayoutConstraint.activate([
            content.leadingAnchor.constraint(equalTo: rootView.leadingAnchor, constant: 18),
            content.trailingAnchor.constraint(equalTo: rootView.trailingAnchor, constant: -18),
            content.topAnchor.constraint(equalTo: rootView.topAnchor, constant: 16),
            content.bottomAnchor.constraint(equalTo: rootView.bottomAnchor, constant: -16),
        ])

        controller.view = rootView
        controller.preferredContentSize = NSSize(width: 260, height: 74)
        return controller
    }

    @objc private func conversationFontSizeSliderChanged(_ sender: NSSlider) {
        let size = Int(sender.doubleValue.rounded())
        updateNativeConversationFontSize(size)
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('litert-native-font-size-change', { detail: { size: \(size) } }));"
        ) { _, error in
            if let error = error {
                NSLog("[EduVis Chrome On-Device AI Studio] Native font size update failed: %@", String(describing: error))
            }
        }
    }

    private func updateNativeConversationFontSize(_ size: Int) {
        guard (12...22).contains(size) else {
            NSLog("[EduVis Chrome On-Device AI Studio] Ignoring out-of-range conversation font size: %d", size)
            return
        }
        currentConversationFontSize = size
        conversationFontSizeSlider?.doubleValue = Double(size)
        conversationFontSizeLabel?.stringValue = "\(size) px"
    }

    @objc private func printChatAsPDF() {
        let operation = webView.printOperation(with: NSPrintInfo.shared)
        operation.showsPrintPanel = true
        operation.showsProgressPanel = true
        operation.run()
    }

    private func resetNativeSession() {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "Hapus seluruh database EduVis Chrome On-Device AI Studio?"
        alert.informativeText = "Sebagai aplikasi native, tindakan ini akan menghapus semua percakapan dan pesan dari semua sesi browser. Tindakan ini tidak dapat dibatalkan."
        alert.addButton(withTitle: "Hapus Sesi")
        alert.addButton(withTitle: "Batal")

        guard alert.runModal() == .alertFirstButtonReturn else {
            return
        }

        webView.evaluateJavaScript("""
        fetch('/api/threads', { method: 'DELETE', cache: 'no-store' })
          .then(async (response) => {
            if (!response.ok) throw new Error('Gagal menghapus sesi');
            window.location.reload();
          })
          .catch((error) => alert(error.message));
        """) { _, error in
            if let error = error {
                NSLog("[EduVis Chrome On-Device AI Studio] Native session reset failed: %@", String(describing: error))
            }
        }
    }

    private func updateNativeModeHint(_ mode: String) {
        let normalized = mode.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !normalized.isEmpty {
            currentWebMode = normalized
            headerStatusLabel?.toolTip = "Mode aktif: \(normalized.uppercased()) · Klik Status Layanan untuk detail"
        }
    }

    private func applyNativeTheme(preference: String, resolved: String) {
        let target: NSAppearance?
        if preference == "system" {
            target = nil
        } else if resolved == "dark" || preference == "dark" {
            target = NSAppearance(named: .darkAqua)
        } else {
            target = NSAppearance(named: .aqua)
        }
        NSApp.appearance = target
        window?.appearance = target
        quickAskPanel?.appearance = target
        lanPanel?.appearance = target
        serviceStatusPanel?.appearance = target
        window?.contentView?.needsDisplay = true
        window?.invalidateShadow()
    }

    @objc private func askClipboardNow() {
        openQuickAskPanel()
    }

    private func refreshQuickAskClipboardPreview() {
        let pb = NSPasteboard.general
        quickAskClipboardText = nil
        quickAskClipboardImageDataUrl = nil

        if let rawText = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
           !rawText.isEmpty {
            let capped = rawText.count > 8000 ? String(rawText.prefix(8000)) + "\n…[dipotong]" : rawText
            quickAskClipboardText = capped
            quickAskClipboardBtn?.title = "Clipboard (\(rawText.count) kar) ✕"
            quickAskClipboardBtn?.isHidden = false
            return
        }

        if let clipImage = NSImage(pasteboard: pb),
           let tiff = clipImage.tiffRepresentation,
           let rep = NSBitmapImageRep(data: tiff) {
            let maxBytes = 1_500_000
            if let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.85]),
               jpegData.count <= maxBytes {
                quickAskClipboardImageDataUrl = "data:image/jpeg;base64,\(jpegData.base64EncodedString())"
                quickAskClipboardBtn?.title = "Gambar Clipboard ✕"
                quickAskClipboardBtn?.isHidden = false
                return
            } else if let pngData = rep.representation(using: .png, properties: [:]),
                      pngData.count <= maxBytes {
                quickAskClipboardImageDataUrl = "data:image/png;base64,\(pngData.base64EncodedString())"
                quickAskClipboardBtn?.title = "Gambar Clipboard ✕"
                quickAskClipboardBtn?.isHidden = false
                return
            }
        }

        quickAskClipboardBtn?.isHidden = true
    }

    @objc private func openQuickAskPanel() {
        if quickAskPanel == nil {
            buildQuickAskPanel()
        }
        quickAskField?.stringValue = ""
        refreshQuickAskClipboardPreview()
        switch currentWebMode {
        case "genui":
            quickAskModeSegment?.selectedSegment = 1
        case "chat":
            quickAskModeSegment?.selectedSegment = 2
        case "agent":
            quickAskModeSegment?.selectedSegment = 3
        case "council":
            quickAskModeSegment?.selectedSegment = 4
        default:
            quickAskModeSegment?.selectedSegment = 0
        }
        quickAskPanel?.center()
        quickAskPanel?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if let field = quickAskField {
            quickAskPanel?.makeFirstResponder(field)
        }
    }

    private func buildQuickAskPanel() {
        let panel = QuickAskPanel(
            contentRect: NSRect(x: 0, y: 0, width: 616, height: 156),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.title = "Quick Ask · EduVis Chrome On-Device AI Studio"
        panel.isMovableByWindowBackground = true
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isReleasedWhenClosed = false
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = true

        let glass = LiquidGlassSurfaceView(
            cornerRadius: 22,
            material: .hudWindow,
            blendingMode: .behindWindow,
            borderAlpha: 0.28
        )
        glass.translatesAutoresizingMaskIntoConstraints = false

        let glow = AmbientGlowBackdropView()
        glow.translatesAutoresizingMaskIntoConstraints = false

        let icon = NSImageView()
        icon.image = NSImage(systemSymbolName: "sparkles", accessibilityDescription: "Quick Ask")
        icon.contentTintColor = .systemBlue
        icon.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 18, weight: .semibold)
        icon.translatesAutoresizingMaskIntoConstraints = false

        let field = NSTextField()
        field.placeholderString = "Tanyakan apa saja ke LiteRT-LM lokal... (Enter untuk kirim)"
        field.font = .systemFont(ofSize: 15.5, weight: .regular)
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.target = self
        field.action = #selector(submitQuickAsk)
        field.translatesAutoresizingMaskIntoConstraints = false
        self.quickAskField = field

        let sendBtn = GlassPillButton(
            title: "Kirim",
            symbolName: "arrow.up.circle.fill",
            style: .accent,
            target: self,
            action: #selector(submitQuickAsk)
        )

        let captureBtn = GlassPillButton(
            title: "Layar",
            symbolName: "viewfinder",
            style: .subtle,
            target: self,
            action: #selector(captureFromQuickAsk)
        )

        let modeSegment = NSSegmentedControl(
            labels: ["Auto", "GenUI", "Chat", "Agent", "Tim"],
            trackingMode: .selectOne,
            target: nil,
            action: nil
        )
        modeSegment.controlSize = .small
        modeSegment.segmentStyle = .capsule
        modeSegment.selectedSegment = 0
        modeSegment.translatesAutoresizingMaskIntoConstraints = false
        self.quickAskModeSegment = modeSegment

        let clipboardBtn = GlassPillButton(
            title: "Clipboard ✕",
            symbolName: "doc.on.clipboard",
            style: .subtle,
            target: self,
            action: #selector(clearQuickAskClipboard)
        )
        clipboardBtn.toolTip = "Klik untuk melepas lampiran konteks clipboard"
        clipboardBtn.isHidden = true
        self.quickAskClipboardBtn = clipboardBtn

        let ringkasBtn = GlassPillButton(
            title: "Ringkas",
            symbolName: "text.alignleft",
            style: .subtle,
            target: self,
            action: #selector(quickAskSummarizeClipboard)
        )
        ringkasBtn.controlSize = .small

        let explainBtn = GlassPillButton(
            title: "Jelaskan/Debug",
            symbolName: "wrench.and.screwdriver",
            style: .subtle,
            target: self,
            action: #selector(quickAskExplainOrDebug)
        )
        explainBtn.controlSize = .small

        let hint = NSTextField(labelWithString: "100% Lokal · Enter kirim · Esc tutup")
        hint.font = .systemFont(ofSize: 11, weight: .medium)
        hint.textColor = .secondaryLabelColor
        hint.translatesAutoresizingMaskIntoConstraints = false

        let row = NSStackView(views: [icon, field, captureBtn, sendBtn])
        row.orientation = .horizontal
        row.alignment = .centerY
        row.spacing = NativeLayout.controlSpacing
        row.translatesAutoresizingMaskIntoConstraints = false

        let metaSpacer = NSView()
        metaSpacer.translatesAutoresizingMaskIntoConstraints = false
        metaSpacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

        let metaRow = NSStackView(views: [modeSegment, clipboardBtn, metaSpacer])
        metaRow.orientation = .horizontal
        metaRow.alignment = .centerY
        metaRow.spacing = NativeLayout.controlSpacing
        metaRow.translatesAutoresizingMaskIntoConstraints = false

        let footerSpacer = NSView()
        footerSpacer.translatesAutoresizingMaskIntoConstraints = false
        footerSpacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

        let footerRow = NSStackView(views: [hint, footerSpacer, ringkasBtn, explainBtn])
        footerRow.orientation = .horizontal
        footerRow.alignment = .centerY
        footerRow.spacing = NativeLayout.controlSpacing
        footerRow.translatesAutoresizingMaskIntoConstraints = false

        glass.addSubview(glow)
        glass.addSubview(row)
        glass.addSubview(metaRow)
        glass.addSubview(footerRow)

        let container = NSView(frame: panel.contentRect(forFrameRect: panel.frame))
        container.addSubview(glass)

        NSLayoutConstraint.activate([
            glass.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            glass.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            glass.topAnchor.constraint(equalTo: container.topAnchor),
            glass.bottomAnchor.constraint(equalTo: container.bottomAnchor),

            glow.leadingAnchor.constraint(equalTo: glass.leadingAnchor),
            glow.trailingAnchor.constraint(equalTo: glass.trailingAnchor),
            glow.topAnchor.constraint(equalTo: glass.topAnchor),
            glow.bottomAnchor.constraint(equalTo: glass.bottomAnchor),

            row.leadingAnchor.constraint(equalTo: glass.leadingAnchor, constant: NativeLayout.panelInset),
            row.trailingAnchor.constraint(equalTo: glass.trailingAnchor, constant: -NativeLayout.panelInset),
            row.topAnchor.constraint(equalTo: glass.topAnchor, constant: 18),

            metaRow.leadingAnchor.constraint(equalTo: glass.leadingAnchor, constant: 48),
            metaRow.trailingAnchor.constraint(equalTo: glass.trailingAnchor, constant: -NativeLayout.panelInset),
            metaRow.topAnchor.constraint(equalTo: row.bottomAnchor, constant: 10),

            footerRow.leadingAnchor.constraint(equalTo: glass.leadingAnchor, constant: 48),
            footerRow.trailingAnchor.constraint(equalTo: glass.trailingAnchor, constant: -NativeLayout.panelInset),
            footerRow.topAnchor.constraint(equalTo: metaRow.bottomAnchor, constant: 10),
        ])

        panel.contentView = container
        self.quickAskPanel = panel
    }

    @objc private func clearQuickAskClipboard() {
        quickAskClipboardText = nil
        quickAskClipboardImageDataUrl = nil
        quickAskClipboardBtn?.isHidden = true
    }

    @objc private func quickAskSummarizeClipboard() {
        if (quickAskField?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            quickAskField?.stringValue = "Ringkas poin utama, tindakan penting, dan kesimpulannya secara terstruktur."
        }
        submitQuickAsk()
    }

    @objc private func quickAskExplainOrDebug() {
        if (quickAskField?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            quickAskField?.stringValue = "Jelaskan konteks, akar masalah, dan langkah solusi terbaiknya."
        }
        submitQuickAsk()
    }

    @objc private func submitQuickAsk() {
        let prompt = (quickAskField?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let clipboardText = quickAskClipboardText
        let imageDataUrl = quickAskClipboardImageDataUrl
        guard !prompt.isEmpty || clipboardText != nil || imageDataUrl != nil else { return }

        let selectedIdx = quickAskModeSegment?.selectedSegment ?? 0
        let mode: String
        switch selectedIdx {
        case 1: mode = "genui"
        case 2: mode = "chat"
        case 3: mode = "agent"
        case 4: mode = "council"
        default: mode = "auto"
        }

        quickAskClipboardText = nil
        quickAskClipboardImageDataUrl = nil
        quickAskClipboardBtn?.isHidden = true
        quickAskPanel?.orderOut(nil)
        showMainWindow()

        var payload: [String: Any] = [
            "prompt": prompt,
            "mode": mode,
            "autoSend": true,
        ]
        if let clipboardText {
            payload["clipboardText"] = clipboardText
        }
        if let imageDataUrl {
            payload["imageDataUrl"] = imageDataUrl
        }

        if let jsonData = try? JSONSerialization.data(withJSONObject: payload, options: []),
           let jsonStr = String(data: jsonData, encoding: .utf8) {
            let js = """
            (function(){
              const payload = \(jsonStr);
              if (typeof window.__litertQuickAsk === 'function') {
                window.__litertQuickAsk(payload);
              }
            })();
            """
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    @objc private func summarizeClipboardNow() {
        guard let text = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty else {
            openQuickAskPanel()
            return
        }
        showMainWindow()
        dispatchQuickAskPayload([
            "prompt": "Buat ringkasan eksekutif singkat (poin-poin kunci) dari teks clipboard berikut:",
            "clipboardText": String(text.prefix(10000)),
            "mode": "chat",
            "autoSend": true,
        ])
    }

    @objc private func translateClipboardNow() {
        guard let text = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty else {
            openQuickAskPanel()
            return
        }
        showMainWindow()
        dispatchQuickAskPayload([
            "prompt": "Terjemahkan teks clipboard berikut secara natural (Indonesia ⇄ Inggris, deteksi otomatis bahasa asal):",
            "clipboardText": String(text.prefix(10000)),
            "mode": "chat",
            "autoSend": true,
        ])
    }

    @objc private func captureFromQuickAsk() {
        quickAskPanel?.orderOut(nil)
        runScreenCapture(autoPrompt: nil)
    }

    @objc private func captureScreenToVision() {
        runScreenCapture(autoPrompt: nil)
    }

    @objc private func captureScreenForOCR() {
        runScreenCapture(autoPrompt: "Ekstrak seluruh teks dan tabel dari tangkapan layar ini secara akurat dalam format Markdown.")
    }

    @objc private func captureScreenForDebug() {
        runScreenCapture(autoPrompt: "Identifikasi error, UI bug, atau kode pada tangkapan layar ini beserta solusi perbaikannya.")
    }

    private func runScreenCapture(autoPrompt: String?) {
        let tmpPath = NSTemporaryDirectory() + "litert-capture-\(Int(Date().timeIntervalSince1970)).png"
        DispatchQueue.global(qos: .userInitiated).async {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            proc.arguments = ["-i", "-x", tmpPath]
            do {
                try proc.run()
                proc.waitUntilExit()
            } catch {
                return
            }

            let fileURL = URL(fileURLWithPath: tmpPath)
            guard proc.terminationStatus == 0,
                  let data = try? Data(contentsOf: fileURL),
                  !data.isEmpty else {
                try? FileManager.default.removeItem(at: fileURL)
                return
            }
            try? FileManager.default.removeItem(at: fileURL)

            let b64 = data.base64EncodedString()
            let dataUrl = "data:image/png;base64,\(b64)"
            let filename = "tangkap-layar-macos.png"

            Task { @MainActor [weak self] in
                guard let self else { return }
                self.showMainWindow()
                let argsArray: [String] = autoPrompt != nil ? [dataUrl, filename, autoPrompt!] : [dataUrl, filename]
                if let jsonData = try? JSONSerialization.data(withJSONObject: argsArray, options: []),
                   let jsonArrayStr = String(data: jsonData, encoding: .utf8) {
                    let js = """
                    (function(){
                      const args = \(jsonArrayStr);
                      if (typeof window.__litertReceiveScreenCapture === 'function') {
                        window.__litertReceiveScreenCapture(args[0], args[1], args[2]);
                      }
                    })();
                    """
                    self.webView.evaluateJavaScript(js, completionHandler: nil)
                }
            }
        }
    }

    // MARK: - Actions

    @objc private func triggerFindInPage() {
        let alert = NSAlert()
        alert.messageText = "Temukan di Halaman"
        alert.informativeText = "Masukkan kata atau frasa yang ingin dicari:"
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.stringValue = lastFindQuery
        field.placeholderString = "Kata kunci..."
        alert.accessoryView = field
        alert.addButton(withTitle: "Cari")
        alert.addButton(withTitle: "Tutup")
        alert.beginSheetModal(for: window) { [weak self] response in
            guard let self, response == .alertFirstButtonReturn else { return }
            let query = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            self.lastFindQuery = query
            guard !query.isEmpty else { return }
            let findConfig = WKFindConfiguration()
            findConfig.caseSensitive = false
            findConfig.wraps = true
            self.webView.find(query, configuration: findConfig) { _ in }
        }
    }

    @objc private func triggerWebCommandPalette() {
        let js = """
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    @objc private func showMainWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func reloadWebView() {
        if hasLoadedMainApp {
            webView.reloadFromOrigin()
        } else {
            loadMainAppFresh()
        }
    }

    @objc private func openInDefaultBrowser() {
        NSWorkspace.shared.open(localURL)
    }

    @objc private func zoomIn() {
        webView.pageZoom = min(2.0, webView.pageZoom + 0.1)
    }

    @objc private func zoomOut() {
        webView.pageZoom = max(0.6, webView.pageZoom - 0.1)
    }

    @objc private func zoomReset() {
        webView.pageZoom = 1.0
    }

    @objc private func showAbout() {
        let alert = NSAlert()
        alert.messageText = "EduVis Chrome On-Device AI Studio · Liquid Glass (Native macOS)"
        alert.informativeText =
            "EduVis Chrome On-Device AI Studio adalah workspace AI 100% lokal berbasis LiteRT-LM & OpenUI dengan Generative UI, Mermaid/HTML/Chart Auto-Renderer, OCR/PDF/Word/Excel, Multi-Agent Council, Gemini Live Voice+Vision + TTS Lokal, serta berbagi jaringan LAN + QR Code.\n\nDeveloper: Subuh Kurniawan\nGitHub: https://github.com/subuh-kurniawan"
        alert.alertStyle = .informational
        alert.addButton(withTitle: "Tutup")
        alert.addButton(withTitle: "Buka GitHub")
        let response = alert.runModal()
        if response == .alertSecondButtonReturn,
           let url = URL(string: "https://github.com/subuh-kurniawan") {
            NSWorkspace.shared.open(url)
        }
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.run()
}
