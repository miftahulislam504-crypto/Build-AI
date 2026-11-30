import 'dart:async';

import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/channels/data/channel_repository.dart';
import 'package:build_ai/features/channels/domain/channel.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

final channelRepositoryProvider = Provider<ChannelRepository>((ref) {
  return ChannelRepository(ref.watch(supabaseClientProvider));
});

/// Opens an address outside the app (the Facebook login). Replaced in tests.
final urlOpenerProvider = Provider<Future<bool> Function(Uri uri)>((ref) {
  return (uri) => launchUrl(uri, mode: LaunchMode.externalApplication);
});

/// The owner's connected channels. Refresh with ref.invalidate after a change.
final channelsProvider = FutureProvider.autoDispose<List<Channel>>((ref) async {
  final shop = await ref.watch(currentShopProvider.future);
  if (shop == null) return const <Channel>[];
  return ref.watch(channelRepositoryProvider).fetchChannels(shop.id);
});

final channelProvider = FutureProvider.autoDispose.family<Channel?, String>((ref, channelId) async {
  final shop = await ref.watch(currentShopProvider.future);
  if (shop == null) return null;
  return ref.watch(channelRepositoryProvider).fetchChannel(shop.id, channelId);
});

/// The WhatsApp number's display name status, mode and free-message use. Refresh with ref.invalidate.
final whatsAppInfoProvider = FutureProvider.autoDispose.family<WhatsAppInfo, String>((ref, channelId) {
  return ref.watch(channelRepositoryProvider).whatsAppInfo(channelId);
});

final channelConversationsProvider =
    FutureProvider.autoDispose.family<List<ChannelConversation>, String>((ref, channelId) {
  return ref.watch(channelRepositoryProvider).fetchConversations(channelId);
});

final channelConversationProvider =
    FutureProvider.autoDispose.family<ChannelConversation?, String>((ref, conversationId) {
  return ref.watch(channelRepositoryProvider).fetchConversation(conversationId);
});

enum ConnectStep { idle, starting, waiting, choosing, connecting, done, failed }

class ConnectState {
  const ConnectState({
    this.step = ConnectStep.idle,
    this.stateId,
    this.loginUrl,
    this.pages = const <LoginPage>[],
    this.error,
    this.channelId,
  });

  final ConnectStep step;
  final String? stateId;
  final String? loginUrl;
  final List<LoginPage> pages;
  final String? error;

  /// Set when the step is done.
  final String? channelId;

  ConnectState copyWith({
    ConnectStep? step,
    String? stateId,
    String? loginUrl,
    List<LoginPage>? pages,
    String? error,
    String? channelId,
    bool clearError = false,
  }) {
    return ConnectState(
      step: step ?? this.step,
      stateId: stateId ?? this.stateId,
      loginUrl: loginUrl ?? this.loginUrl,
      pages: pages ?? this.pages,
      error: clearError ? null : (error ?? this.error),
      channelId: channelId ?? this.channelId,
    );
  }
}

/// Runs the Facebook connection: start, open Facebook, wait for the server to have the Pages, let the
/// owner choose one, connect it.
class ConnectController extends AutoDisposeNotifier<ConnectState> {
  Timer? _timer;

  @override
  ConnectState build() {
    ref.onDispose(() => _timer?.cancel());
    return const ConnectState();
  }

  ChannelRepository get _repo => ref.read(channelRepositoryProvider);

  Future<void> start() async {
    _timer?.cancel();
    state = const ConnectState(step: ConnectStep.starting);
    try {
      final started = await _repo.startFacebookLogin();
      state = ConnectState(step: ConnectStep.waiting, stateId: started.stateId, loginUrl: started.loginUrl);
      await _open(started.loginUrl);
      _startPolling();
    } on ChannelException catch (e) {
      state = ConnectState(step: ConnectStep.failed, error: e.message);
    }
  }

  Future<void> _open(String url) async {
    final opened = await ref.read(urlOpenerProvider)(Uri.parse(url));
    if (!opened) {
      state = state.copyWith(error: 'The app could not open Facebook. Use the button to try again.');
    }
  }

  /// Opens the Facebook login again (the browser was closed).
  Future<void> reopen() async {
    final url = state.loginUrl;
    if (url == null) return;
    state = state.copyWith(clearError: true);
    await _open(url);
  }

  void _startPolling() {
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => check());
  }

  /// Asks the server whether Facebook has finished. Called by the timer and by the "I have finished" button.
  Future<void> check() async {
    final stateId = state.stateId;
    if (stateId == null || state.step != ConnectStep.waiting) return;
    try {
      final status = await _repo.loginStatus(stateId);
      if (state.step != ConnectStep.waiting) return;
      switch (status.phase) {
        case LoginPhase.waiting:
          return;
        case LoginPhase.ready:
          _timer?.cancel();
          state = state.copyWith(step: ConnectStep.choosing, pages: status.pages, clearError: true);
        case LoginPhase.error:
          _timer?.cancel();
          state = state.copyWith(step: ConnectStep.failed, error: status.error ?? 'Facebook login failed.');
        case LoginPhase.expired:
          _timer?.cancel();
          state = state.copyWith(step: ConnectStep.failed, error: 'The Facebook login expired. Start again.');
      }
    } on ChannelException catch (e) {
      // A server that is not set up will not get better by waiting.
      _timer?.cancel();
      state = state.copyWith(step: ConnectStep.failed, error: e.message);
    }
  }

  Future<void> choose(LoginPage page) async {
    final stateId = state.stateId;
    if (stateId == null || state.step != ConnectStep.choosing) return;
    state = state.copyWith(step: ConnectStep.connecting, clearError: true);
    try {
      final channelId = await _repo.connectPage(stateId: stateId, pageId: page.id);
      ref.invalidate(channelsProvider);
      state = state.copyWith(step: ConnectStep.done, channelId: channelId);
    } on ChannelException catch (e) {
      // Stay on the list so the owner can pick another Page.
      state = state.copyWith(step: ConnectStep.choosing, error: e.message);
    }
  }
}

final connectControllerProvider = NotifierProvider.autoDispose<ConnectController, ConnectState>(ConnectController.new);

enum WhatsAppConnectStep { idle, starting, waiting, done, failed }

class WhatsAppConnectState {
  const WhatsAppConnectState({this.step = WhatsAppConnectStep.idle, this.stateId, this.connectUrl, this.error, this.channelId});

  final WhatsAppConnectStep step;
  final String? stateId;
  final String? connectUrl;
  final String? error;

  /// Set when the step is done.
  final String? channelId;

  WhatsAppConnectState copyWith({WhatsAppConnectStep? step, String? error, String? channelId, bool clearError = false}) {
    return WhatsAppConnectState(
      step: step ?? this.step,
      stateId: stateId,
      connectUrl: connectUrl,
      error: clearError ? null : (error ?? this.error),
      channelId: channelId ?? this.channelId,
    );
  }
}

/// Runs the WhatsApp connection: start, open the signup page in the browser, wait until the server has
/// saved the number. The business token never reaches the app.
class WhatsAppConnectController extends AutoDisposeNotifier<WhatsAppConnectState> {
  Timer? _timer;

  @override
  WhatsAppConnectState build() {
    ref.onDispose(() => _timer?.cancel());
    return const WhatsAppConnectState();
  }

  ChannelRepository get _repo => ref.read(channelRepositoryProvider);

  Future<void> start() async {
    _timer?.cancel();
    state = const WhatsAppConnectState(step: WhatsAppConnectStep.starting);
    try {
      final started = await _repo.startWhatsAppSignup();
      state = WhatsAppConnectState(step: WhatsAppConnectStep.waiting, stateId: started.stateId, connectUrl: started.connectUrl);
      await _open(started.connectUrl);
      _timer = Timer.periodic(const Duration(seconds: 2), (_) => check());
    } on ChannelException catch (e) {
      state = WhatsAppConnectState(step: WhatsAppConnectStep.failed, error: e.message);
    }
  }

  Future<void> _open(String url) async {
    final opened = await ref.read(urlOpenerProvider)(Uri.parse(url));
    if (!opened) {
      state = state.copyWith(error: 'The app could not open the browser. Use the button to try again.');
    }
  }

  /// Opens the signup page again (the browser was closed).
  Future<void> reopen() async {
    final url = state.connectUrl;
    if (url == null) return;
    state = state.copyWith(clearError: true);
    await _open(url);
  }

  /// Asks the server whether the signup has finished. Called by the timer and by the "I have finished" button.
  Future<void> check() async {
    final stateId = state.stateId;
    if (stateId == null || state.step != WhatsAppConnectStep.waiting) return;
    try {
      final status = await _repo.whatsAppSignupStatus(stateId);
      if (state.step != WhatsAppConnectStep.waiting) return;
      switch (status.phase) {
        case LoginPhase.waiting:
          return;
        case LoginPhase.ready:
          _timer?.cancel();
          ref.invalidate(channelsProvider);
          state = state.copyWith(step: WhatsAppConnectStep.done, channelId: status.channelId, clearError: true);
        case LoginPhase.error:
          _timer?.cancel();
          state = state.copyWith(step: WhatsAppConnectStep.failed, error: status.error ?? 'The WhatsApp connection failed.');
        case LoginPhase.expired:
          _timer?.cancel();
          state = state.copyWith(step: WhatsAppConnectStep.failed, error: 'The WhatsApp connection expired. Start again.');
      }
    } on ChannelException catch (e) {
      // A server that is not set up will not get better by waiting.
      _timer?.cancel();
      state = state.copyWith(step: WhatsAppConnectStep.failed, error: e.message);
    }
  }
}

final whatsAppConnectControllerProvider =
    NotifierProvider.autoDispose<WhatsAppConnectController, WhatsAppConnectState>(WhatsAppConnectController.new);
