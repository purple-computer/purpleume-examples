// What the app reads from the show's server. Plain Dart, no widgets, so the
// tests can check it without a device.

/// A product on the host's strip. Prices are in the currency's smallest unit.
class Product {
  const Product({required this.id, required this.name, required this.price, required this.currency});
  factory Product.fromJson(Map<String, dynamic> j) =>
      Product(id: j['id'] as String, name: j['name'] as String, price: j['price'] as int, currency: j['currency'] as String);
  final String id;
  final String name;
  final int price;
  final String currency;
}

/// The card under the video: the product on screen, its stock and sold count.
class ProductCard {
  const ProductCard({
    required this.id,
    required this.name,
    required this.price,
    required this.currency,
    required this.stock,
    required this.sold,
  });
  factory ProductCard.fromJson(Map<String, dynamic> j) => ProductCard(
        id: j['id'] as String,
        name: j['name'] as String,
        price: j['price'] as int,
        currency: j['currency'] as String,
        stock: j['stock'] as int,
        sold: j['sold'] as int,
      );
  final String id;
  final String name;
  final int price;
  final String currency;
  final int stock;
  final int sold;

  bool get soldOut => stock <= 0;
  String get stockLine => soldOut ? 'Sold out' : '$stock left · $sold sold';
}

class Comment {
  const Comment({required this.id, required this.from, required this.identity, required this.text});
  factory Comment.fromJson(Map<String, dynamic> j) =>
      Comment(id: j['id'] as int, from: j['from'] as String, identity: j['identity'] as String, text: j['text'] as String);
  final int id;
  final String from;
  final String identity;
  final String text;
}

/// One answer of GET /api/feed.
class Feed {
  const Feed({required this.card, required this.pinned, required this.comments, required this.shown, required this.ended});
  factory Feed.fromJson(Map<String, dynamic> j) => Feed(
        card: j['card'] == null ? null : ProductCard.fromJson(j['card'] as Map<String, dynamic>),
        pinned: j['pinned'] == null ? null : Comment.fromJson(j['pinned'] as Map<String, dynamic>),
        comments: [for (final c in j['comments'] as List) Comment.fromJson(c as Map<String, dynamic>)],
        shown: [for (final c in j['shown'] as List) ProductCard.fromJson(c as Map<String, dynamic>)],
        ended: j['ended'] as bool,
      );
  final ProductCard? card;
  final Comment? pinned;
  final List<Comment> comments;
  final List<ProductCard> shown;
  final bool ended;
}

/// The answer of POST /api/join.
class Session {
  const Session({required this.value, required this.role, required this.identity, required this.name, required this.products});
  factory Session.fromJson(Map<String, dynamic> j) => Session(
        value: j['session'] as String,
        role: j['role'] as String,
        identity: j['identity'] as String,
        name: j['name'] as String,
        products: [for (final p in j['products'] as List) Product.fromJson(p as Map<String, dynamic>)],
      );

  /// Sent as `Authorization: Bearer` on every request after joining.
  final String value;
  final String role;
  final String identity;
  final String name;
  final List<Product> products;

  bool get isHost => role == 'host';
}

/// The host's identity starts with `host-`: the server decides it from the passcode.
bool isHostIdentity(String identity) => identity.startsWith('host-');

const _symbols = {'usd': r'$', 'eur': '€', 'gbp': '£', 'jpy': '¥', 'cad': r'CA$', 'aud': r'A$'};
const _noDecimals = {'jpy', 'krw', 'vnd', 'clp', 'isk'};

/// A price in the currency's smallest unit, for people: 2400 usd is $24.00, 2400 jpy is ¥2400.
String formatPrice(int amount, String currency) {
  final code = currency.toLowerCase();
  final symbol = _symbols[code] ?? '${code.toUpperCase()} ';
  if (_noDecimals.contains(code)) return '$symbol$amount';
  return '$symbol${(amount / 100).toStringAsFixed(2)}';
}
