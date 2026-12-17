import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/features/customers/application/customer_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The text of the warning. A flag is a warning for the owner, never a block.
const String networkFlagWarning =
    'Other EZ Sales AI shops had parcels to this number cancelled or returned. '
    'This is a warning, not a block. Check with the customer before you ship.';

/// Shows the fraud network's warning for the customer of an order, when the network flags the number.
/// It reads the same live flag as My Customers (no extra lookup is used), and shows nothing when there is no
/// customer, no flag, or the network cannot be reached.
class NetworkFlagNotice extends ConsumerWidget {
  const NetworkFlagNotice({super.key, required this.customerId});

  final String? customerId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final id = customerId;
    if (id == null) return const SizedBox.shrink();
    final customer = ref.watch(customerProvider(id)).valueOrNull;
    if (customer == null || !customer.networkFlagged) return const SizedBox.shrink();
    return const Padding(
      padding: EdgeInsets.only(top: AppSpacing.m, bottom: AppSpacing.s),
      child: InlineNotice.info(networkFlagWarning),
    );
  }
}
