import 'package:flutter/material.dart';

/// One of the five primary destinations (bottom bar on phones, top dock on wide screens).
class AppDestination {
  const AppDestination({
    required this.label,
    required this.icon,
    required this.path,
  });

  final String label;
  final IconData icon;
  final String path;
}

class AppDestinations {
  const AppDestinations._();

  static const List<AppDestination> primary = <AppDestination>[
    AppDestination(label: 'Home', icon: Icons.home_outlined, path: '/home'),
    AppDestination(label: 'Inbox', icon: Icons.inbox_outlined, path: '/inbox'),
    AppDestination(label: 'Orders', icon: Icons.receipt_long_outlined, path: '/orders'),
    AppDestination(label: 'Inventory', icon: Icons.inventory_2_outlined, path: '/inventory'),
    AppDestination(label: 'More', icon: Icons.more_horiz, path: '/more'),
  ];
}

/// An entry on the More screen.
class MoreDestination {
  const MoreDestination({
    required this.slug,
    required this.title,
    required this.description,
    required this.icon,
    this.available = false,
  });

  final String slug;
  final String title;
  final String description;
  final IconData icon;

  /// False while the section is still being built.
  final bool available;

  String get path => '/more/$slug';
}

class MoreDestinations {
  const MoreDestinations._();

  static const List<MoreDestination> all = <MoreDestination>[
    MoreDestination(
      slug: 'billing',
      title: 'Plan and billing',
      description: 'Your plan, and how to buy or renew it.',
      icon: Icons.workspace_premium_outlined,
      available: true,
    ),
    MoreDestination(
      slug: 'playground',
      title: 'AI Playground',
      description: 'Test your AI agent by chatting with it. Nothing is sent to customers.',
      icon: Icons.forum_outlined,
      available: true,
    ),
    MoreDestination(
      slug: 'agents',
      title: 'Agents',
      description: 'Connect Messenger, control when the AI replies. Connect WhatsApp too.',
      icon: Icons.smart_toy_outlined,
      available: true,
    ),
    MoreDestination(
      slug: 'content',
      title: 'Content',
      description: 'Generate posts, Reels hooks and pinned comments.',
      icon: Icons.article_outlined,
      available: true,
    ),
    MoreDestination(
      slug: 'ad-plan',
      title: 'Ad plan',
      description: 'Build a day-by-day ad plan with a budget split.',
      icon: Icons.campaign_outlined,
      available: true,
    ),
    MoreDestination(
      slug: 'couriers',
      title: 'Couriers',
      description: 'Connect Steadfast, Pathao, RedX, Paperfly or CarryBee, book parcels and track them.',
      icon: Icons.local_shipping_outlined,
      available: true,
    ),
    MoreDestination(
      slug: 'fraud-check',
      title: 'Fraud check',
      description: 'Check a phone number against other EZ Sales AI shops before you ship.',
      icon: Icons.shield_outlined,
      available: true,
    ),
    MoreDestination(
      slug: 'customers',
      title: 'Customers',
      description: 'Order history and caution marks.',
      icon: Icons.people_outline,
      available: true,
    ),
    MoreDestination(
      slug: 'analytics',
      title: 'Analytics',
      description: 'Sales, orders and AI reply usage.',
      icon: Icons.show_chart,
      available: true,
    ),
    MoreDestination(
      slug: 'settings',
      title: 'Settings',
      description: 'Your account and plan.',
      icon: Icons.settings_outlined,
      available: true,
    ),
  ];
  /// Shown on the More screen only to users in the admins table (the operator). It is not in [all], which is
  /// what every owner sees.
  static const MoreDestination admin = MoreDestination(
    slug: 'admin',
    title: 'Admin',
    description: 'Payments, shops, plans and the AI trace. Only you see this.',
    icon: Icons.admin_panel_settings_outlined,
    available: true,
  );
}
