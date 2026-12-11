import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/app_theme.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Widget _host(Widget child) {
  return MaterialApp(
    theme: AppTheme.light(),
    home: Scaffold(body: Center(child: child)),
  );
}

void main() {
  testWidgets('EmptyState shows its text and runs the action', (tester) async {
    var taps = 0;
    await tester.pumpWidget(
      _host(
        EmptyState(
          title: 'No orders yet',
          message: 'Orders will appear here.',
          actionLabel: 'Open settings',
          onAction: () => taps++,
        ),
      ),
    );

    expect(find.text('No orders yet'), findsOneWidget);
    expect(find.text('Orders will appear here.'), findsOneWidget);

    await tester.tap(find.text('Open settings'));
    await tester.pump();
    expect(taps, 1);
  });

  testWidgets('EmptyState without an action shows no button', (tester) async {
    await tester.pumpWidget(
      _host(const EmptyState(title: 'Empty', message: 'Nothing here.')),
    );
    expect(find.byType(OutlinedButton), findsNothing);
  });

  testWidgets('AppButton in loading state shows a spinner and ignores taps', (tester) async {
    var taps = 0;
    await tester.pumpWidget(
      _host(AppButton(label: 'Sign in', loading: true, onPressed: () => taps++)),
    );

    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(find.text('Sign in'), findsNothing);

    await tester.tap(find.byType(FilledButton));
    await tester.pump();
    expect(taps, 0);
  });

  testWidgets('AppButton runs onPressed when idle', (tester) async {
    var taps = 0;
    await tester.pumpWidget(
      _host(AppButton(label: 'Sign in', onPressed: () => taps++)),
    );
    await tester.tap(find.text('Sign in'));
    await tester.pump();
    expect(taps, 1);
  });

  testWidgets('StatusBadge and InlineNotice render their labels', (tester) async {
    await tester.pumpWidget(
      _host(
        const Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            StatusBadge(label: 'Coming soon'),
            InlineNotice.error('Email or password is incorrect.'),
            InlineNotice.info('A reset link is on its way.'),
          ],
        ),
      ),
    );

    expect(find.text('Coming soon'), findsOneWidget);
    expect(find.text('Email or password is incorrect.'), findsOneWidget);
    expect(find.byIcon(Icons.error_outline), findsOneWidget);
    expect(find.byIcon(Icons.info_outline), findsOneWidget);
  });


  testWidgets('ChoiceGroup reports the tapped option', (tester) async {
    String? picked;
    await tester.pumpWidget(
      _host(
        ChoiceGroup<String>(
          options: const <String>['Product', 'Service'],
          selected: 'Product',
          onChanged: (v) => picked = v,
          labelOf: (v) => v,
        ),
      ),
    );
    await tester.tap(find.text('Service'));
    await tester.pump();
    expect(picked, 'Service');
  });

  testWidgets('MultiChoiceGroup toggles options on and off', (tester) async {
    var latest = <String>{'cod'};
    await tester.pumpWidget(
      _host(
        StatefulBuilder(
          builder: (context, setState) {
            return MultiChoiceGroup<String>(
              options: const <String>['cod', 'bkash'],
              selected: latest,
              onChanged: (v) => setState(() => latest = v),
              labelOf: (v) => v,
            );
          },
        ),
      ),
    );
    await tester.tap(find.text('bkash'));
    await tester.pump();
    expect(latest, <String>{'cod', 'bkash'});
    await tester.tap(find.text('cod'));
    await tester.pump();
    expect(latest, <String>{'bkash'});
  });

  test('navigation has the five destinations from the plan, in order', () {
    expect(
      AppDestinations.primary.map((d) => d.label).toList(),
      <String>['Home', 'Inbox', 'Orders', 'Inventory', 'More'],
    );
    expect(
      MoreDestinations.all.map((d) => d.title).toList(),
      <String>[
        'Plan and billing',
        'AI Playground',
        'Agents',
        'Content',
        'Ad plan',
        'Couriers',
        'Fraud check',
        'Customers',
        'Analytics',
        'Settings',
      ],
    );
  });

  test('every More destination has a unique slug', () {
    final slugs = MoreDestinations.all.map((d) => d.slug).toList();
    expect(slugs.toSet().length, slugs.length);
  });
}
