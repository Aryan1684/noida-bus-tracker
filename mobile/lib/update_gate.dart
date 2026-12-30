import 'service_design.dart';
export 'mobile_config.dart' show needsAndroidUpdate;
import 'mobile_config.dart';
import 'dart:async';
import 'transit_loader.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'secure_http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

const distributionChannel = String.fromEnvironment(
  'APP_DISTRIBUTION',
  defaultValue: 'website',
);
const storeDistribution =
    distributionChannel == 'phonepe' ||
    distributionChannel == 'play' ||
    distributionChannel == 'govin';
String storeName(String channel) => switch (channel) {
  'govin' => 'Gov.in AppStore',
  'phonepe' => 'PhonePe Appstore',
  _ => 'Google Play Store',
};

class RequiredNoticeContent {
  final String version, message;
  final List<String> features;
  const RequiredNoticeContent({
    required this.version,
    required this.message,
    required this.features,
  });
  static RequiredNoticeContent? parse(Object? raw) {
    if (raw is! Map) return null;
    final version = raw['version'],
        message = raw['message'],
        features = raw['features'];
    if (version is! String || !RegExp(r'^\d+\.\d+\.\d+$').hasMatch(version))
      return null;
    if (message is! String ||
        message.length > 500 ||
        features is! List ||
        features.length > 8)
      return null;
    if (features.any((item) => item is! String || item.length > 180))
      return null;
    return RequiredNoticeContent(
      version: version,
      message: message,
      features: List<String>.from(features),
    );
  }


}

class UpdateChannels {
  final Uri? phonepe, play;
  final RequiredNoticeContent? requiredNotice;
  const UpdateChannels({this.phonepe, this.play, this.requiredNotice});
  static Uri? _link(Object? value, Set<String> hosts) {
    final url = value is String ? Uri.tryParse(value) : null;
    return url != null &&
            url.scheme == 'https' &&
            hosts.contains(url.host) &&
            url.userInfo.isEmpty &&
            !url.hasFragment
        ? url
        : null;
  }

  static Future<UpdateChannels> fetch() async {
    try {
      final r = await http
          .get(cfg.link('channels'), headers: {'Cache-Control': 'no-cache'})
          .timeout(const Duration(seconds: 3));
      if (r.statusCode != 200 || r.bodyBytes.length > 4096)
        return const UpdateChannels();
      final data = jsonDecode(r.body);
      if (data is! Map || data['schema'] != 1) return const UpdateChannels();
      return UpdateChannels(
        phonepe: _link(data['phonepe_url'], {
          'phonepeappstore.com',
          'www.phonepeappstore.com',
          'indusappstore.com',
          'www.indusappstore.com',
          'app.indusappstore.com',
        }),
        play: _link(data['play_url'], {'play.google.com'}),
        requiredNotice: RequiredNoticeContent.parse(data['required_notice']),
      );
    } catch (_) {
      return const UpdateChannels();
    }
  }
}

class UpdateStoreButtons extends StatelessWidget {
  final UpdateChannels channels;
  const UpdateStoreButtons({super.key, this.channels = const UpdateChannels()});
  Future<void> _open(BuildContext context, Uri url) async {
    try {
      if (await launchUrl(url, mode: LaunchMode.externalApplication)) return;
    } catch (_) {}
    if (context.mounted)
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Could not open the store. Please try again.'),
        ),
      );
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    Widget store(String key, String name, IconData icon, Uri? url) => Opacity(
      opacity: url == null ? 0.60 : 1.0,
      child: OutlinedButton.icon(
        key: Key(key),
        onPressed: url == null ? null : () => _open(context, url),
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(0, 48),
          disabledForegroundColor: colors.onSurface,
          side: BorderSide(color: colors.outlineVariant),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
        icon: Icon(icon),
        label: Text(name, textAlign: TextAlign.center),
      ),
    );
    final available = <Widget>[
      if (channels.play != null)
        store(
          'play-update',
          'Google Play Store',
          Icons.shop_outlined,
          channels.play,
        ),
      if (channels.phonepe != null)
        store(
          'phonepe-update',
          'PhonePe Appstore',
          Icons.storefront_outlined,
          channels.phonepe,
        ),
    ];
    final pending = <Widget>[
      if (channels.play == null)
        store('play-update', 'Google Play Store', Icons.shop_outlined, null),
      if (channels.phonepe == null)
        store(
          'phonepe-update',
          'PhonePe Appstore',
          Icons.storefront_outlined,
          null,
        ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final button in available) ...[button, const SizedBox(height: 6)],
        if (pending.isNotEmpty) ...[
          const SizedBox(height: 6),
          Text(
            'Coming Soon',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: colors.onSurfaceVariant,
              fontWeight: FontWeight.w700,
              fontSize: 12,
              letterSpacing: .4,
            ),
          ),
          const SizedBox(height: 7),
          for (final button in pending) ...[button, const SizedBox(height: 6)],
        ],
      ],
    );
  }
}

// Mandatory and optional notices consume the same response at launch/resume.
Future<Object?>? _request;
(int,String)? _requestKey;
final _requestAge=Stopwatch();
Future<Object?> versionManifest(String version) {
  final key=(cfg.revision,version);
  if(_requestKey==key && _request!=null && _requestAge.elapsed.inSeconds<10)return _request!;
  _requestKey=key;
  _requestAge..reset()..start();
  return _request=() async {
    try {
      final result=await http.get(cfg.link('version'), headers:{
        'Cache-Control':'no-cache','X-App-Version':version
      }).timeout(const Duration(seconds:5));
      if(result.statusCode==200 && result.bodyBytes.length<=131072 && cfg.revision==key.$1){
        return jsonDecode(result.body);
      }
    }catch(_){
      // Keep the last verified minimum when offline.
    }
    return null;
  }();
}

class AndroidUpdateGate extends StatefulWidget {
  final Widget child;
  const AndroidUpdateGate({super.key, required this.child});
  @override
  State<AndroidUpdateGate> createState() => _AndroidUpdateGateState();
}

class _AndroidUpdateGateState extends State<AndroidUpdateGate>
    with WidgetsBindingObserver {
  Timer? timer;
  bool checking = false, ready = false;
  String? requiredVersion;
  String? installed;
  UpdateChannels channels = const UpdateChannels();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_check());
    config.addListener(_changed);
    timer = Timer.periodic(cfg.interval('maintenance'), (_) => _check());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_check());
  }

  @override
  void dispose() {
    config.removeListener(_changed);
    timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  void _apply(String minimum) {
    if (!mounted || installed == null) return;
    final next = needsAndroidUpdate(installed!, minimum) ? minimum : null;
    if (ready && next == requiredVersion) return;
    if (next != null && requiredVersion == null) {
      Navigator.of(context).popUntil((route) => route.isFirst);
      unawaited(
        const MethodChannel('noidabus/fleet').invokeMethod<void>('closeFleet'),
      );
    }
    setState(() {
      requiredVersion = next;
      ready = true;
    });
  }

  void _changed() {
    timer?.cancel();
    timer = Timer.periodic(cfg.interval('maintenance'), (_) => _check());
    unawaited(_check());
  }

  Future<void> _check() async {
    final revision = cfg.revision;
    if (checking) return;
    checking = true;
    try {
      installed ??= (await PackageInfo.fromPlatform()).version;
      if (storeDistribution) {
        // Config is already cached. Direct-download rules never block store users.
        _apply(cfg.policy(distributionChannel)?.minimum ?? '0.0.0');
        if (mounted) setState(() {});
        return;
      }
      final prefs = await SharedPreferences.getInstance();
      final cacheKey = 'android_required_minimum_$installed';
      final saved = prefs.getString(cacheKey);
      if (!ready && saved != null && needsAndroidUpdate(installed!, saved))
        _apply(saved);
      if (mounted && !ready) setState(() => ready = true);
      final data=await versionManifest(installed!);
      if (!mounted || revision != cfg.revision || data is! Map) return;
      final minimum=data['minimum_version'];
      if(minimum is String && RegExp(r'^\d+\.\d+\.\d+$').hasMatch(minimum)){
        _apply(minimum);
        await prefs.setString(cacheKey,minimum);
        if(requiredVersion!=null){
          final links=await UpdateChannels.fetch();
          if(mounted&&revision==cfg.revision)setState(()=>channels=links);
        }
      }
    } catch (_) {
      // Keep the last verified requirement during a network outage.
    } finally {
      checking = false;
      if (mounted && revision != cfg.revision) unawaited(_check());
      if (mounted && !ready) setState(() => ready = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!ready)
      return const Scaffold(
        body: Center(child: TransitLoader(label: 'Opening tracker',compact:true)),
      );
    if (requiredVersion == null) return widget.child;
    return RequiredUpdateNotice(
      minimum: requiredVersion!,
      channels: channels,
      onClose: SystemNavigator.pop,
      channel: distributionChannel,
      onUpdate: () async {
        if (storeDistribution) {
          final policy = cfg.policy(distributionChannel);
          try {
            if (policy != null &&
                await launchUrl(
                  policy.listing,
                  mode: LaunchMode.externalApplication,
                ))
              return;
          } catch (_) {}
          if (context.mounted)
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(
                  'Open ${storeName(distributionChannel)} to check for updates.',
                ),
              ),
            );
          return;
        }
        try {
          if (await launchUrl(
            cfg.link(
              cfg.downloadKey(installed??'0.0.0'),
            ),
            mode: LaunchMode.externalApplication,
          )) {
            if (context.mounted)
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(
                    cfg.downloadKey(installed??'0.0.0')=='android-update.html'
                        ? 'Update guide opened. Follow the instructions for your installed version.'
                        : 'Download requested. Open the APK from your browser downloads.',
                  ),
                ),
              );
            return;
          }
        } catch (_) {}
        if (context.mounted)
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'Could not open the download. Check your connection and try again.',
              ),
            ),
          );
      },
    );
  }
}

class RequiredUpdateNotice extends StatelessWidget {
  final String minimum, channel;
  final VoidCallback onUpdate, onClose;
  final UpdateChannels channels;
  const RequiredUpdateNotice({
    super.key,
    this.channel = "website",
    required this.minimum,
    required this.onUpdate,
    required this.onClose,
    this.channels = const UpdateChannels(),
  });
  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final remote = channels.requiredNotice;
    final content = remote?.version==minimum?remote:null;
    final design=ServiceDesign.of(context,'required');
    return PopScope(
      canPop: false,
      child: Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: EdgeInsets.all(design.padding),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if(design.data['icon']==null)Center(child:Image.asset('assets/brand.png',width:64,height:64))
                    else design.badge(Icons.system_update_rounded),
                    const SizedBox(height: 16),
                    Text(
                      'MANDATORY UPDATE',
                      textAlign: TextAlign.center,
                      style: theme.textTheme.labelLarge?.copyWith(
                        color: colors.error,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 1.2,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      design.text('title',design.hindi?'अपडेट ज़रूरी है':'Update required'),
                      textAlign: TextAlign.center,
                      style: theme.textTheme.headlineMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 12),
                    DecoratedBox(
                      decoration: BoxDecoration(
                        color: design.accent.withValues(alpha:.13),
                        borderRadius: BorderRadius.circular(design.radius),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          children: [
                            Text(
                              'Update to version $minimum or later',
                              textAlign: TextAlign.center,
                              style: theme.textTheme.titleLarge?.copyWith(
                                color: colors.onSurface,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Text(
                              design.text('message',content != null && content.message.isNotEmpty
                                  ? content.message
                                  : 'Update Noida Bus Tracker now to continue using live bus tracking, route information and other app services.',limit:300),
                              textAlign: TextAlign.center,
                              style: theme.textTheme.bodyMedium?.copyWith(
                                color: colors.onSurface,
                                height: 1.45,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    if (channel != 'website')
                      FilledButton.icon(
                        key: Key('$channel-update'),
                        style:design.button,onPressed: onUpdate,
                        icon: const Icon(Icons.storefront),
                        label: Text('Update on ${storeName(channel)}'),
                      )
                    else ...[
                      FilledButton.icon(
                        key: const Key('direct-update'),
                        style:design.button,onPressed: onUpdate,
                        icon: const Icon(Icons.download),
                        label: Text(design.text('action',design.hindi?'अभी अपडेट करें':'Update Now · Direct Download',limit:24)),
                      ),
                      const SizedBox(height: 8),
                      UpdateStoreButtons(channels: channels),
                    ],
                    if (content != null && content.features.isNotEmpty) ...[
                      const SizedBox(height: 16),
                      Text(
                        'What’s new in v${content.version}',
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 8),
                      for (final feature in content.features)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(
                                Icons.check_circle_outline,
                                size: 19,
                                color: colors.primary,
                              ),
                              const SizedBox(width: 9),
                              Expanded(
                                child: Text(
                                  feature,
                                  style: theme.textTheme.bodyMedium,
                                ),
                              ),
                            ],
                          ),
                        ),
                    ],
                    TextButton(
                      onPressed: onClose,
                      child: const Text('Close app'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
