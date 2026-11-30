import 'package:build_ai/app.dart';
import 'package:build_ai/core/config/app_env.dart';
import 'package:build_ai/features/setup/setup_required_app.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show Supabase;

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // A build without Supabase values would fail on start. Show what is missing instead.
  final missing = AppEnv.missingKeys();
  if (missing.isNotEmpty) {
    runApp(SetupRequiredApp(missingKeys: missing));
    return;
  }

  await Supabase.initialize(
    url: AppEnv.supabaseUrl,
    anonKey: AppEnv.supabaseAnonKey,
  );
  runApp(const ProviderScope(child: BuildAiApp()));
}
