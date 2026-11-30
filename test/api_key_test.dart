import 'dart:math';

import 'package:build_ai/features/inventory/domain/api_key.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('generated keys have the prefix, a fixed length and differ from each other', () {
    final a = generateApiKey();
    final b = generateApiKey();
    expect(a.startsWith(apiKeyPrefix), isTrue);
    expect(a.length, apiKeyPrefix.length + 40);
    expect(a, isNot(b));
  });

  test('a seeded generator is repeatable', () {
    expect(generateApiKey(random: Random(7)), generateApiKey(random: Random(7)));
  });

  test('hashApiKey matches the SHA-256 the public API computes', () {
    // Same value as supabase/functions/_shared/auth.test.ts.
    expect(
      hashApiKey('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  test('the shown prefix never reveals the whole key', () {
    final key = generateApiKey();
    expect(apiKeyPrefixOf(key).length, apiKeyPrefix.length + 6);
    expect(key.startsWith(apiKeyPrefixOf(key)), isTrue);
  });

  test('ApiKeyInfo reads the database row', () {
    final info = ApiKeyInfo.fromJson(<String, dynamic>{
      'id': 'k1',
      'name': 'My website',
      'key_prefix': 'bai_live_abc123',
      'created_at': '2026-11-17T10:00:00+00:00',
      'last_used_at': null,
      'revoked_at': '2026-11-18T10:00:00+00:00',
    });
    expect(info.name, 'My website');
    expect(info.lastUsedAt, isNull);
    expect(info.isRevoked, isTrue);
  });
}
