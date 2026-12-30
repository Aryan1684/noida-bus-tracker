/// Never forward an installer lookup, coordinate query or analytics payload
/// across redirects. Only configured, idempotent reads have a second endpoint.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'mobile_config.dart';

bool _retry(http.Response response, bool fleet) {
  final status = response.statusCode;
  if (status != 200 && status < 500) return false;
  Object? body;
  try {
    body = jsonDecode(utf8.decode(response.bodyBytes));
  } on FormatException {
    return true;
  }
  if (body is Map) {
    final detail = body['detail'];
    if (body['maintenance'] == true ||
        body['update_required'] == true ||
        (detail is Map && detail['code'] == 'traffic_busy'))
      return false;
  }
  if (status >= 500 || body == null) return true;
  if (!fleet) return false;
  if (body is! Map || body['buses'] is! List) return true;
  final buses = body['buses'] as List;
  return ![null, 'available', 'empty'].contains(body['feed_state']) ||
      (buses.isNotEmpty &&
          buses.every((b) => b is Map && b['snapshot_stale'] == true));
}

Future<http.Response> get(
  Uri url, {
  Map<String, String>? headers,
  http.Client? client,
  Duration timeout = const Duration(seconds: 12),
}) async {
  final other = cfg.alternate(url);
  final fleet = [
    'buses',
    'nearby',
  ].any((key) => url.toString().split('?').first == cfg.url(key));
  Future<http.Response> read(Uri uri, Duration limit) =>
      _send('GET', uri, headers, null, client, limit);
  if (other == null) return read(url, timeout);
  final first = timeout < const Duration(seconds: 6)
      ? timeout ~/ 2
      : const Duration(seconds: 3);
  try {
    final result = await read(url, first);
    if (!_retry(result, fleet)) return result;
  } catch (e) {
    if (e is! TimeoutException &&
        e is! IOException &&
        e is! http.ClientException)
      rethrow;
  }
  return read(other, timeout - first);
}

Future<http.Response> post(
  Uri url, {
  Map<String, String>? headers,
  String? body,
}) => _send('POST', url, headers, body, null, const Duration(seconds: 30));

Future<http.Response> _send(
  String method,
  Uri url,
  Map<String, String>? headers,
  String? body,
  http.Client? injected,
  Duration timeout,
) async {
  if (!secure(url.toString()))
    throw const FormatException('No secure endpoint available');
  final client = injected ?? http.Client();
  try {
    final request = http.Request(method, url)..followRedirects = false;
    if (headers != null) request.headers.addAll(headers);
    if (body != null) request.body = body;
    return await client
        .send(request)
        .then(http.Response.fromStream)
        .timeout(timeout);
  } finally {
    if (injected == null) client.close();
  }
}
