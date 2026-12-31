import 'speed_history_chart.dart';
import 'package:flutter/material.dart';
import 'journey.dart';
import 'verified.dart';
import 'commute.dart' show LocalText;
import 'route_catalogue.dart';

class NearbyCard extends StatelessWidget {
  final Bus bus;
  final bool saved, following, expanded;
  final VoidCallback? toggle, etaAction, more;
  final VoidCallback save, follow;
  const NearbyCard({
    super.key,
    required this.bus,
    required this.saved,
    required this.following,
    this.toggle,
    this.etaAction,
    this.more,
    this.expanded = false,
    required this.save,
    required this.follow,
  });

  @override
  Widget build(BuildContext context) {
    final t = context.tr, scheme = Theme.of(context).colorScheme;
    final id = bus['bus_id'].toString(), type = vehicleType(id);
    final dd = type == 'double', known = dd || type == 'normal';
    final dark = scheme.brightness == Brightness.dark;
    final accent = dark ? const Color(0xffcdbfff) : const Color(0xff52417f);
    final age = gpsAge(bus), fresh = live(bus);
    final ago = age == null
        ? t('Time unknown', 'समय अज्ञात')
        : age < 60
        ? t('${age}s ago', '$age सेकंड पहले')
        : t('${age ~/ 60}m ago', '${age ~/ 60} मिनट पहले');
    final km = number(bus['distance_km']);
    final speed = bus['speed_valid'] == false ? null : number(bus['speed']);
    String? label(List<String> keys) => keys
        .map((k) => bus[k])
        .whereType<String>()
        .map((v) => v.trim())
        .where(
          (v) => v.isNotEmpty && !['unknown', 'null'].contains(v.toLowerCase()),
        )
        .firstOrNull;
    final current = label(['stopped_at', 'current_stop']);
    final place = label(['nearby_place', 'location_label']);
    final last = label(['last_passed_stop', 'last_stop']);
    final location =
        current ??
        place ??
        (last != null
            ? t('Last passed · $last', 'पिछला स्टॉप · $last')
            : t('Location unavailable', 'स्थान उपलब्ध नहीं'));
    final safe =
        fresh &&
        bus['possible_diversion'] != true &&
        bus['gps_route_anomaly'] != true &&
        bus['route_match_status'] != 'off_route';
    final candidate = label(['likely_next_stop', 'likely_towards']);
    final next = safe && candidate != current ? candidate : null;
    final route = RouteCatalogue.busRoute(bus) ?? label(['route_id']);
    final minutes = number(bus['eta_minutes'])?.ceil();
    final eta = safe && bus['eta_status'] == 'arriving'
        ? t('Arriving', 'पहुँच रही है')
        : safe &&
              bus['eta_status'] == 'estimated' &&
              minutes != null &&
              minutes > 0
        ? t('~$minutes min', '~$minutes मिनट')
        : t('ETA unavailable', 'समय उपलब्ध नहीं');
    final moving = fresh && speed != null && speed >= 3;
    final status = !fresh
        ? t('Last known', 'पिछली स्थिति')
        : moving
        ? t('Moving', 'चल रही है')
        : speed == null
        ? t('Live', 'लाइव')
        : t('Stopped', 'रुकी है');
    final badge = !fresh
        ? scheme.error
        : moving
        ? (dark ? const Color(0xff71eac1) : const Color(0xff007655))
        : accent;
    final caption = TextStyle(
      fontSize: 12,
      fontWeight: FontWeight.w600,
      color: scheme.onSurfaceVariant,
    );
    Widget point(String title, String value, bool first) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 3),
          child: Container(
            width: 10,
            height: 10,
            decoration: BoxDecoration(
              color: first ? null : accent,
              border: Border.all(color: accent, width: 2),
              borderRadius: BorderRadius.circular(first ? 6 : 2),
            ),
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: caption),
              Text(
                value,
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
        ),
      ],
    );
    final stops = Stack(
      children: [
        Positioned(
          left: 4,
          top: 14,
          bottom: 14,
          child: Container(width: 1, color: accent.withValues(alpha: .4)),
        ),
        Column(
          children: [
            point(
              fresh
                  ? t('Current location', 'वर्तमान स्थान')
                  : t('Last known location', 'पिछला स्थान'),
              location,
              true,
            ),
            const SizedBox(height: 10),
            point(
              t('Likely towards', 'संभावित अगला स्टॉप'),
              next ??
                  (safe
                      ? t('Checking route…', 'रूट की जाँच…')
                      : t('Unavailable', 'उपलब्ध नहीं')),
              false,
            ),
          ],
        ),
      ],
    );
    final metrics = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(t('Distance', 'दूरी'), style: caption),
        Text(
          km == null
              ? '—'
              : km < 1
              ? '${(km * 1000).round()} m'
              : '${km.toStringAsFixed(1)} km',
          style: TextStyle(
            color: accent,
            fontWeight: FontWeight.w900,
            fontSize: 19,
          ),
        ),
        if (fresh && speed != null)
          Text(
            '${speed.toStringAsFixed(1)} km/h',
            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
          ),
      ],
    );
    return Card(
      margin: const EdgeInsets.only(top: 12),
      elevation: 0,
      color: dark ? scheme.surfaceContainer : const Color(0xfff0f2f8),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: BorderSide(color: accent, width: following ? 2.5 : 1.4),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: toggle,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 10, 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: accent,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(
                      Icons.directions_bus_outlined,
                      color: dark ? Colors.black : Colors.white,
                    ),
                  ),
                  const SizedBox(width: 9),
                  Expanded(
                    flex: 2,
                    child: Text(
                      id,
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                  Flexible(
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 5,
                      ),
                      decoration: BoxDecoration(
                        color: badge.withValues(alpha: .09),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(
                        '● $status',
                        style: TextStyle(
                          fontSize: 12,
                          color: badge,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ),
                  IconButton(
                    onPressed: save,
                    icon: Icon(
                      saved ? Icons.bookmark : Icons.bookmark_border,
                      color: accent,
                    ),
                    tooltip: saved
                        ? t('Remove favourite', 'पसंदीदा से हटाएँ')
                        : t('Save bus', 'बस सेव करें'),
                  ),
                ],
              ),
              Wrap(
                spacing: 10,
                children: [
                  if (route != null)
                    Text(
                      t('Route $route', 'रूट $route'),
                      style: TextStyle(
                        color: accent,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  Text(
                    dd
                        ? t('Double-decker', 'डबल डेकर')
                        : known
                        ? t('Normal', 'सामान्य')
                        : t('Type unconfirmed', 'प्रकार की पुष्टि नहीं'),
                    style: caption,
                  ),
                ],
              ),
              const SizedBox(height: 12),
              LayoutBuilder(
                builder: (context, c) =>
                    c.maxWidth < 248 ||
                        MediaQuery.textScalerOf(context).scale(14) > 18
                    ? Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [stops, metrics],
                      )
                    : Row(
                        children: [
                          Expanded(child: stops),
                          const SizedBox(width: 8),
                          SizedBox(width: 84, child: metrics),
                        ],
                      ),
              ),
              const SizedBox(height: 8),
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(t('Updated $ago', 'अपडेट $ago'), style: caption),
                  if (toggle != null || more != null)
                    TextButton.icon(
                      onPressed: toggle ?? more,
                      icon: Icon(
                        expanded ? Icons.expand_less : Icons.expand_more,
                      ),
                      label: Text(t('Trip details', 'यात्रा विवरण')),
                    ),
                ],
              ),
              if (expanded) ...[
                if (last != null)
                  Text(t('Last passed · $last', 'पिछला स्टॉप · $last')),
                Text(t('Speed history', 'गति का इतिहास'), style: caption),
                SpeedHistoryChart(
                  samples: bus['speed_history'],
                  serverTime: bus['history_server_time'] ?? bus['gps_fix_time'],
                  currentSpeed: speed,
                  currentValid: fresh && speed != null,
                ),
              ],
              const Divider(height: 12),
              Wrap(
                alignment: WrapAlignment.spaceAround,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  TextButton.icon(
                    onPressed: etaAction,
                    icon: const Icon(Icons.schedule, size: 18),
                    label: Text(
                      eta == t('ETA unavailable', 'समय उपलब्ध नहीं')
                          ? 'ETA'
                          : eta,
                    ),
                  ),
                  FilledButton.icon(
                    key: ValueKey("track-$id"),
                    style: FilledButton.styleFrom(
                      backgroundColor: accent,
                      foregroundColor: dark ? Colors.black : Colors.white,
                    ),
                    onPressed: follow,
                    icon: const Icon(Icons.near_me, size: 17),
                    label: Text(
                      following
                          ? t('Stop tracking', 'ट्रैकिंग रोकें')
                          : t('Follow', 'ट्रैक करें'),
                    ),
                  ),
                  if (more != null)
                    TextButton.icon(
                      onPressed: more,
                      icon: const Icon(Icons.more_horiz),
                      label: Text(t('More', 'और')),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
