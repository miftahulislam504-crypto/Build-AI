import 'package:build_ai/core/router/auth_redirect.dart';
import 'package:build_ai/core/router/destinations.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/features/ad_plan/presentation/ad_plan_history_screen.dart';
import 'package:build_ai/features/ad_plan/presentation/ad_plan_screen.dart';
import 'package:build_ai/features/ai/presentation/playground_screen.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/auth/presentation/login_screen.dart';
import 'package:build_ai/features/auth/presentation/splash_screen.dart';
import 'package:build_ai/features/billing/presentation/billing_screen.dart';
import 'package:build_ai/features/channels/presentation/agents_screen.dart';
import 'package:build_ai/features/channels/presentation/whatsapp_connect_screen.dart';
import 'package:build_ai/features/channels/presentation/channel_screen.dart';
import 'package:build_ai/features/channels/presentation/connect_screen.dart';
import 'package:build_ai/features/channels/presentation/conversations_screen.dart';
import 'package:build_ai/features/content/presentation/content_history_screen.dart';
import 'package:build_ai/features/content/presentation/content_screen.dart';
import 'package:build_ai/features/couriers/presentation/book_courier_screen.dart';
import 'package:build_ai/features/couriers/presentation/courier_screen.dart';
import 'package:build_ai/features/couriers/presentation/couriers_screen.dart';
import 'package:build_ai/features/home/home_screen.dart';
import 'package:build_ai/features/inbox/inbox_screen.dart';
import 'package:build_ai/features/inventory/presentation/api_access_screen.dart';
import 'package:build_ai/features/inventory/presentation/csv_import_screen.dart';
import 'package:build_ai/features/inventory/presentation/inventory_screen.dart';
import 'package:build_ai/features/inventory/presentation/item_form_screen.dart';
import 'package:build_ai/features/knowledge/presentation/knowledge_form_screen.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:build_ai/features/shop/presentation/shop_form_screen.dart';
import 'package:build_ai/features/more/feature_placeholder_screen.dart';
import 'package:build_ai/features/more/more_screen.dart';
import 'package:build_ai/features/analytics/presentation/analytics_screen.dart';
import 'package:build_ai/features/customers/presentation/customer_detail_screen.dart';
import 'package:build_ai/features/customers/presentation/customers_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_config_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_payments_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_plans_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_reports_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_shops_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_trace_screen.dart';
import 'package:build_ai/features/admin/presentation/admin_health_screen.dart';
import 'package:build_ai/features/fraud/presentation/fraud_screen.dart';
import 'package:build_ai/features/orders/presentation/manual_order_screen.dart';
import 'package:build_ai/features/orders/presentation/order_detail_screen.dart';
import 'package:build_ai/features/orders/presentation/order_edit_screen.dart';
import 'package:build_ai/features/orders/presentation/orders_screen.dart';
import 'package:build_ai/features/settings/settings_screen.dart';
import 'package:build_ai/features/shell/app_shell.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// A short fade with a tiny rise. Skipped when the system asks to reduce motion.
CustomTransitionPage<void> fadePage({
  required GoRouterState state,
  required Widget child,
}) {
  return CustomTransitionPage<void>(
    key: state.pageKey,
    child: child,
    transitionDuration: AppMotion.fast,
    reverseTransitionDuration: AppMotion.fast,
    transitionsBuilder: (context, animation, secondaryAnimation, child) {
      if (MediaQuery.of(context).disableAnimations) return child;
      final curved = CurvedAnimation(parent: animation, curve: AppMotion.curve);
      return FadeTransition(
        opacity: curved,
        child: SlideTransition(
          position: Tween<Offset>(begin: const Offset(0, 0.015), end: Offset.zero).animate(curved),
          child: child,
        ),
      );
    },
  );
}

/// Tab roots switch instantly (the shell keeps each tab's state).
Page<void> _tabPage(GoRouterState state, Widget child) {
  return NoTransitionPage<void>(key: state.pageKey, child: child);
}

final routerProvider = Provider<GoRouter>((ref) {
  // Tells the router to re-run its redirect whenever the auth state changes.
  final refresh = ValueNotifier<int>(0);
  ref.listen(authStateProvider, (previous, next) => refresh.value++);
  ref.listen(currentShopProvider, (previous, next) => refresh.value++);
  ref.onDispose(refresh.dispose);

  final router = GoRouter(
    initialLocation: '/splash',
    refreshListenable: refresh,
    redirect: (context, state) {
      final auth = ref.read(authStateProvider);
      final shop = ref.read(currentShopProvider);
      return resolveAppRedirect(
        authLoading: auth.isLoading,
        isSignedIn: auth.valueOrNull != null,
        // While an already-known shop is being refreshed (after editing the profile) stay put;
        // only a first lookup sends the user to the splash screen.
        shopLoading: shop.isLoading && shop.valueOrNull == null,
        shopFailed: shop.hasError && !shop.isLoading,
        hasShop: shop.valueOrNull != null,
        location: state.matchedLocation,
      );
    },
    routes: <RouteBase>[
      GoRoute(path: '/', redirect: (context, state) => '/home'),
      GoRoute(
        path: '/splash',
        pageBuilder: (context, state) => fadePage(state: state, child: const SplashScreen()),
      ),
      GoRoute(
        path: '/login',
        pageBuilder: (context, state) => fadePage(state: state, child: const LoginScreen()),
      ),
      GoRoute(
        path: '/onboarding',
        pageBuilder: (context, state) => fadePage(state: state, child: const ShopFormScreen()),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) {
          return AppShell(navigationShell: navigationShell);
        },
        branches: <StatefulShellBranch>[
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/home',
                pageBuilder: (context, state) => _tabPage(state, const HomeScreen()),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/inbox',
                pageBuilder: (context, state) => _tabPage(state, const InboxScreen()),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/orders',
                pageBuilder: (context, state) => _tabPage(state, const OrdersScreen()),
                routes: <RouteBase>[
                  // "new" comes before ":id" so it is not read as an order id.
                  GoRoute(
                    path: 'new',
                    pageBuilder: (context, state) => fadePage(state: state, child: const ManualOrderScreen()),
                  ),
                  GoRoute(
                    path: ':id',
                    pageBuilder: (context, state) => fadePage(
                      state: state,
                      child: OrderDetailScreen(orderId: state.pathParameters['id']!),
                    ),
                    routes: <RouteBase>[
                      GoRoute(
                        path: 'edit',
                        pageBuilder: (context, state) => fadePage(
                          state: state,
                          child: OrderEditScreen(orderId: state.pathParameters['id']!),
                        ),
                      ),
                      GoRoute(
                        path: 'courier',
                        pageBuilder: (context, state) => fadePage(
                          state: state,
                          child: BookCourierScreen(orderId: state.pathParameters['id']!),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/inventory',
                pageBuilder: (context, state) => _tabPage(state, const InventoryScreen()),
                routes: <RouteBase>[
                  GoRoute(
                    path: 'new',
                    pageBuilder: (context, state) => fadePage(state: state, child: const ItemFormScreen()),
                  ),
                  GoRoute(
                    path: 'import',
                    pageBuilder: (context, state) => fadePage(state: state, child: const CsvImportScreen()),
                  ),
                  GoRoute(
                    path: 'api-access',
                    pageBuilder: (context, state) => fadePage(state: state, child: const ApiAccessScreen()),
                  ),
                  GoRoute(
                    path: 'knowledge/new',
                    pageBuilder: (context, state) =>
                        fadePage(state: state, child: const KnowledgeFormScreen()),
                  ),
                  GoRoute(
                    path: 'knowledge/:id',
                    pageBuilder: (context, state) => fadePage(
                      state: state,
                      child: KnowledgeFormScreen(entryId: state.pathParameters['id']),
                    ),
                  ),
                  GoRoute(
                    path: ':id',
                    pageBuilder: (context, state) => fadePage(
                      state: state,
                      child: ItemFormScreen(itemId: state.pathParameters['id']),
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/more',
                pageBuilder: (context, state) => _tabPage(state, const MoreScreen()),
                routes: <RouteBase>[
                  // The operator's screens. Everyone can reach the address, but the server answers only users in
                  // the admins table, and the screen says "Not allowed" to everyone else.
                  GoRoute(
                    path: 'admin',
                    pageBuilder: (context, state) => fadePage(state: state, child: const AdminScreen()),
                    routes: <RouteBase>[
                      GoRoute(path: 'payments', pageBuilder: (context, state) => fadePage(state: state, child: const AdminPaymentsScreen())),
                      GoRoute(
                        path: 'shops',
                        pageBuilder: (context, state) => fadePage(state: state, child: const AdminShopsScreen()),
                        routes: <RouteBase>[
                          GoRoute(
                            path: ':id',
                            pageBuilder: (context, state) => fadePage(state: state, child: AdminShopScreen(shopId: state.pathParameters['id']!)),
                          ),
                        ],
                      ),
                      GoRoute(path: 'plans', pageBuilder: (context, state) => fadePage(state: state, child: const AdminPlansScreen())),
                      GoRoute(path: 'reports', pageBuilder: (context, state) => fadePage(state: state, child: const AdminReportsScreen())),
                      GoRoute(path: 'health', pageBuilder: (context, state) => fadePage(state: state, child: const AdminHealthScreen())),
                      GoRoute(path: 'trace', pageBuilder: (context, state) => fadePage(state: state, child: const AdminTraceScreen())),
                      GoRoute(path: 'config', pageBuilder: (context, state) => fadePage(state: state, child: const AdminConfigScreen())),
                    ],
                  ),
                  for (final destination in MoreDestinations.all)
                    GoRoute(
                      path: destination.slug,
                      pageBuilder: (context, state) {
                        return fadePage(
                          state: state,
                          child: switch (destination.slug) {
                            'settings' => const SettingsScreen(),
                            'billing' => const BillingScreen(),
                            'playground' => const PlaygroundScreen(),
                            'agents' => const AgentsScreen(),
                            'couriers' => const CouriersScreen(),
                            'fraud-check' => const FraudScreen(),
                            'customers' => const CustomersScreen(),
                            'analytics' => const AnalyticsScreen(),
                            'content' => const ContentScreen(),
                            'ad-plan' => const AdPlanScreen(),
                            _ => FeaturePlaceholderScreen(destination: destination),
                          },
                        );
                      },
                      routes: <RouteBase>[
                        if (destination.slug == 'agents') ...<RouteBase>[
                          GoRoute(
                            path: 'connect',
                            pageBuilder: (context, state) => fadePage(state: state, child: const ConnectScreen()),
                          ),
                          GoRoute(
                            path: 'connect-whatsapp',
                            pageBuilder: (context, state) => fadePage(state: state, child: const WhatsAppConnectScreen()),
                          ),
                          // Messenger pages and WhatsApp numbers share the same screens.
                          for (final platform in const <String>['messenger', 'whatsapp'])
                            GoRoute(
                              path: '$platform/:id',
                              pageBuilder: (context, state) => fadePage(
                                state: state,
                                child: ChannelScreen(channelId: state.pathParameters['id']!),
                              ),
                              routes: <RouteBase>[
                                GoRoute(
                                  path: 'chats',
                                  pageBuilder: (context, state) => fadePage(
                                    state: state,
                                    child: ConversationsScreen(channelId: state.pathParameters['id']!),
                                  ),
                                  routes: <RouteBase>[
                                    GoRoute(
                                      path: ':conversationId',
                                      pageBuilder: (context, state) => fadePage(
                                        state: state,
                                        child: ConversationScreen(
                                          channelId: state.pathParameters['id']!,
                                          conversationId: state.pathParameters['conversationId']!,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                        ],
                        if (destination.slug == 'content')
                          GoRoute(
                            path: 'history',
                            pageBuilder: (context, state) => fadePage(state: state, child: const ContentHistoryScreen()),
                          ),
                        if (destination.slug == 'ad-plan')
                          GoRoute(
                            path: 'history',
                            pageBuilder: (context, state) => fadePage(state: state, child: const AdPlanHistoryScreen()),
                          ),
                        if (destination.slug == 'couriers')
                          GoRoute(
                            path: ':provider',
                            pageBuilder: (context, state) => fadePage(
                              state: state,
                              child: CourierScreen(provider: state.pathParameters['provider']!),
                            ),
                          ),
                        if (destination.slug == 'customers')
                          GoRoute(
                            path: ':id',
                            pageBuilder: (context, state) => fadePage(
                              state: state,
                              child: CustomerDetailScreen(customerId: state.pathParameters['id']!),
                            ),
                          ),
                        if (destination.slug == 'settings')
                          GoRoute(
                            path: 'shop',
                            pageBuilder: (context, state) => fadePage(
                              state: state,
                              child: const ShopFormScreen(editing: true),
                            ),
                          ),
                      ],
                    ),
                ],
              ),
            ],
          ),
        ],
      ),
    ],
  );

  ref.onDispose(router.dispose);
  return router;
});
