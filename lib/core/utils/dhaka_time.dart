/// Bangladesh has no daylight saving time, so Asia/Dhaka is always UTC+6.
///
/// The server counts AI replies per Asia/Dhaka calendar day; this gives the same day on the phone.
String dhakaDay(DateTime now) {
  final local = now.toUtc().add(const Duration(hours: 6));
  String two(int n) => n.toString().padLeft(2, '0');
  return '${local.year.toString().padLeft(4, '0')}-${two(local.month)}-${two(local.day)}';
}

/// "Just now", "5 min ago", "3 h ago", "2 d ago".
String timeAgo(DateTime then, DateTime now) {
  final diff = now.difference(then);
  if (diff.inMinutes < 1) return 'Just now';
  if (diff.inMinutes < 60) return '${diff.inMinutes} min ago';
  if (diff.inHours < 24) return '${diff.inHours} h ago';
  return '${diff.inDays} d ago';
}

/// Weekday (0 = Sunday ... 6 = Saturday) and minutes since midnight, on the Asia/Dhaka clock.
({int weekday, int minutes}) dhakaWeekdayAndMinutes(DateTime now) {
  final local = now.toUtc().add(const Duration(hours: 6));
  return (weekday: local.weekday % 7, minutes: local.hour * 60 + local.minute);
}

/// "3:40 PM" on the Asia/Dhaka clock.
String dhakaClock(DateTime time) {
  final local = time.toUtc().add(const Duration(hours: 6));
  final hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  final minute = local.minute.toString().padLeft(2, '0');
  return '$hour:$minute ${local.hour < 12 ? 'AM' : 'PM'}';
}

/// True when the time is exactly midnight on the Asia/Dhaka clock.
bool isDhakaMidnight(DateTime time) {
  final local = time.toUtc().add(const Duration(hours: 6));
  return local.hour == 0 && local.minute == 0;
}

const List<String> _months = <String>[
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/// "20 Nov 2026" on the Asia/Dhaka calendar.
String dhakaDateLabel(DateTime time) {
  final local = time.toUtc().add(const Duration(hours: 6));
  return '${local.day} ${_months[local.month - 1]} ${local.year}';
}

/// "20 Nov 2026, 3:40 PM" on the Asia/Dhaka clock.
String dhakaDateTimeLabel(DateTime time) => '${dhakaDateLabel(time)}, ${dhakaClock(time)}';

/// The Asia/Dhaka day [days] days before [now], as yyyy-mm-dd.
String dhakaDayBefore(DateTime now, int days) {
  return dhakaDay(now.subtract(Duration(days: days)));
}

/// "20 Nov" from a yyyy-mm-dd string (chart labels).
String shortDayLabel(String day) {
  final parts = day.split('-');
  if (parts.length != 3) return day;
  final month = int.tryParse(parts[1]);
  final d = int.tryParse(parts[2]);
  if (month == null || d == null || month < 1 || month > 12) return day;
  return '$d ${_months[month - 1]}';
}
