import 'package:build_ai/features/customers/application/customer_providers.dart';
import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:build_ai/features/customers/presentation/network_flag_notice.dart';
import 'package:build_ai/features/fraud/domain/fraud.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'customer_models_test.dart' show customerJson;

Widget host(Widget child, List<Override> overrides) {
  // A new key for every pump: Riverpod does not allow the number of overrides of one scope to change.
  return ProviderScope(
    key: UniqueKey(),
    overrides: overrides,
    child: MaterialApp(home: Scaffold(body: child)),
  );
}

void main() {
  final plain = Customer.fromJson(customerJson());
  final flagged = plain.withNetwork(
    const NetworkInfo(customerId: 'cu1', delivered: 1, cancelled: 2, returned: 0, flagged: true),
  );

  testWidgets('a flagged customer shows the warning, in words that never block', (tester) async {
    await tester.pumpWidget(host(
      const NetworkFlagNotice(customerId: 'cu1'),
      <Override>[customerProvider('cu1').overrideWith((ref) async => flagged)],
    ));
    await tester.pumpAndSettle();
    expect(find.text(networkFlagWarning), findsOneWidget);
    expect(networkFlagWarning.contains('not a block'), isTrue);
  });

  testWidgets('an unflagged customer, no customer, or no answer shows nothing', (tester) async {
    await tester.pumpWidget(host(
      const NetworkFlagNotice(customerId: 'cu1'),
      <Override>[customerProvider('cu1').overrideWith((ref) async => plain)],
    ));
    await tester.pumpAndSettle();
    expect(find.text(networkFlagWarning), findsNothing);

    await tester.pumpWidget(host(const NetworkFlagNotice(customerId: null), <Override>[]));
    await tester.pumpAndSettle();
    expect(find.text(networkFlagWarning), findsNothing);

    await tester.pumpWidget(host(
      const NetworkFlagNotice(customerId: 'cu1'),
      <Override>[customerProvider('cu1').overrideWith((ref) async => throw Exception('offline'))],
    ));
    await tester.pumpAndSettle();
    expect(find.text(networkFlagWarning), findsNothing);
  });
}
