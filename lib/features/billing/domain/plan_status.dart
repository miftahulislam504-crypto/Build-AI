import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/features/shop/domain/shop.dart';

enum PlanState {
  /// No plan has been given to the shop yet: the AI agent does not answer customers.
  none,

  /// A plan with more than 3 days left, or one with no end date.
  active,

  /// A plan that ends in 3 days or less.
  endingSoon,

  /// The end date has passed.
  ended,
}

/// Where the shop stands with its plan, worked out from the shop row alone (no new server call).
class PlanStatus {
  const PlanStatus({required this.state, this.planName, this.endsAt});

  final PlanState state;

  /// The plan's name for display ("Growth"), or null when there is no plan.
  final String? planName;
  final DateTime? endsAt;

  /// True when the owner should be nudged towards buying or renewing.
  bool get needsAttention => state != PlanState.active;

  factory PlanStatus.of(Shop? shop, DateTime now) {
    final id = shop?.planId;
    if (shop == null || id == null) return const PlanStatus(state: PlanState.none);

    final name = planLabel(id);
    final end = shop.planExpiresAt;
    if (end == null) return PlanStatus(state: PlanState.active, planName: name);
    if (end.isBefore(now)) return PlanStatus(state: PlanState.ended, planName: name, endsAt: end);
    if (end.difference(now).inDays <= 3) {
      return PlanStatus(state: PlanState.endingSoon, planName: name, endsAt: end);
    }
    return PlanStatus(state: PlanState.active, planName: name, endsAt: end);
  }

  /// "growth" becomes "Growth".
  static String planLabel(String id) {
    final text = id.trim();
    if (text.isEmpty) return id;
    return '${text.substring(0, 1).toUpperCase()}${text.substring(1)}';
  }

  /// One line for the plan card.
  String get summary {
    final end = endsAt;
    switch (state) {
      case PlanState.none:
        return 'No plan yet. The AI agent does not answer customers.';
      case PlanState.active:
        return end == null ? 'Active' : 'Active until ${dhakaDateLabel(end)}';
      case PlanState.endingSoon:
        return 'Ends on ${dhakaDateLabel(end!)}';
      case PlanState.ended:
        return 'Ended on ${dhakaDateLabel(end!)}';
    }
  }

  /// Title and message of the banner on Home, or null when no nudge is needed.
  ({String title, String message, String action})? get banner {
    switch (state) {
      case PlanState.none:
        return (
          title: 'Choose a plan to switch on your AI agent',
          message: 'Without a plan the AI does not answer your customers.',
          action: 'See plans',
        );
      case PlanState.endingSoon:
        return (
          title: 'Your plan ends on ${dhakaDateLabel(endsAt!)}',
          message: 'Renew to keep the AI agent answering customers.',
          action: 'Renew',
        );
      case PlanState.ended:
        return (
          title: 'Your plan ended on ${dhakaDateLabel(endsAt!)}',
          message: 'Renew to keep the AI agent answering customers.',
          action: 'Renew',
        );
      case PlanState.active:
        return null;
    }
  }
}
