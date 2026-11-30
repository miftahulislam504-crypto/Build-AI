import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/fraud/data/fraud_repository.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final fraudRepositoryProvider = Provider<FraudRepository>((ref) {
  return FraudRepository(ref.watch(supabaseClientProvider));
});
