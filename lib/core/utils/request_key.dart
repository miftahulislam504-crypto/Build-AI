import 'dart:math';

/// A random key for one action of the user, such as one press of "Create order". The server returns the first
/// result when it gets the same key again, so a retry after a lost answer cannot do the action twice.
String newRequestKey({Random? random}) {
  final rng = random ?? Random.secure();
  final bytes = List<int>.generate(16, (_) => rng.nextInt(256));
  return bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
}
