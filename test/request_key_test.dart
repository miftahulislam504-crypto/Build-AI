import 'dart:math';

import 'package:build_ai/core/utils/request_key.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a key is 32 hex characters and differs from the next one', () {
    final a = newRequestKey();
    final b = newRequestKey();
    expect(a, matches(RegExp(r'^[0-9a-f]{32}$')));
    expect(a, isNot(b));
  });

  test('a seeded generator is repeatable', () {
    expect(newRequestKey(random: Random(3)), newRequestKey(random: Random(3)));
  });
}
