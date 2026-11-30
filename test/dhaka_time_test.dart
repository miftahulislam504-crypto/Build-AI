import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('dhakaDateLabel uses the Dhaka calendar', () {
    expect(dhakaDateLabel(DateTime.utc(2026, 11, 20, 3)), '20 Nov 2026');
    // 20:00 UTC is 02:00 the next day in Dhaka (UTC+6).
    expect(dhakaDateLabel(DateTime.utc(2026, 11, 20, 20)), '21 Nov 2026');
    expect(dhakaDateLabel(DateTime.utc(2026, 12, 31, 19)), '1 Jan 2027');
  });

  test('dhakaDayBefore counts back whole days', () {
    final now = DateTime.utc(2026, 11, 20, 10);
    expect(dhakaDayBefore(now, 0), '2026-11-20');
    expect(dhakaDayBefore(now, 6), '2026-11-14');
    expect(dhakaDayBefore(now, 20), '2026-10-31');
  });

  test('shortDayLabel', () {
    expect(shortDayLabel('2026-11-05'), '5 Nov');
    expect(shortDayLabel('2026-01-31'), '31 Jan');
    expect(shortDayLabel('bad'), 'bad');
    expect(shortDayLabel('2026-13-01'), '2026-13-01');
  });
}
