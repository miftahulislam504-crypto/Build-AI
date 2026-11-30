import 'dart:convert';
import 'dart:math';

import 'package:crypto/crypto.dart';

const String apiKeyPrefix = 'bai_live_';

/// A new random API key. Generated on the device; only its hash is stored in the database.
String generateApiKey({Random? random}) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  final rng = random ?? Random.secure();
  final body = List<String>.generate(40, (_) => alphabet[rng.nextInt(alphabet.length)]).join();
  return '$apiKeyPrefix$body';
}

/// SHA-256 as lowercase hex. The public API hashes the incoming key the same way.
String hashApiKey(String key) => sha256.convert(utf8.encode(key)).toString();

/// First characters shown in the list so the owner can tell keys apart.
String apiKeyPrefixOf(String key) => key.substring(0, apiKeyPrefix.length + 6);

class ApiKeyInfo {
  const ApiKeyInfo({
    required this.id,
    required this.name,
    required this.prefix,
    required this.createdAt,
    required this.lastUsedAt,
    required this.revokedAt,
  });

  final String id;
  final String name;
  final String prefix;
  final DateTime createdAt;
  final DateTime? lastUsedAt;
  final DateTime? revokedAt;

  bool get isRevoked => revokedAt != null;

  static const String columns = 'id, name, key_prefix, created_at, last_used_at, revoked_at';

  factory ApiKeyInfo.fromJson(Map<String, dynamic> json) {
    DateTime? parse(Object? v) => v == null ? null : DateTime.tryParse(v as String)?.toLocal();
    return ApiKeyInfo(
      id: json['id'] as String,
      name: json['name'] as String,
      prefix: json['key_prefix'] as String,
      createdAt: parse(json['created_at']) ?? DateTime.now(),
      lastUsedAt: parse(json['last_used_at']),
      revokedAt: parse(json['revoked_at']),
    );
  }
}
