import 'package:flutter/material.dart';

Color feedbackRatingColor(int rating, Brightness brightness) {
  final dark = brightness == Brightness.dark;
  if (rating <= 2) return dark ? const Color(0xFFFFB4AB) : const Color(0xFFB42318);
  if (rating == 3) return dark ? const Color(0xFFFFD666) : const Color(0xFF946200);
  return dark ? const Color(0xFF8DE7A7) : const Color(0xFF137333);
}

class FeedbackRating extends StatelessWidget {
  final int rating;
  final ValueChanged<int>? onChanged;
  const FeedbackRating({super.key, required this.rating, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = feedbackRatingColor(rating, theme.brightness);
    final hi=Localizations.localeOf(context).languageCode=='hi';
    final labels = hi?const ['रेटिंग चुनें','बहुत खराब','खराब','ठीक','अच्छा','बहुत अच्छा']:const ['Select a rating', 'Very poor', 'Poor', 'Average', 'Good', 'Excellent'];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(hi?'आपका अनुभव कैसा था? *':'How was your experience? *', style: theme.textTheme.titleSmall),
        const SizedBox(height: 8),
        Row(
          children: List.generate(5, (index) {
            final value = index + 1;
            final filled = value <= rating;
            return Expanded(
              child: Semantics(
                selected: value == rating,
                child: IconButton(
                  tooltip: '$value out of 5 — ${labels[value]}',
                  padding: EdgeInsets.zero,
                  onPressed: onChanged == null ? null : () => onChanged!(value),
                  icon: Icon(filled ? Icons.star_rounded : Icons.star_border_rounded,
                    key: ValueKey('feedback-star-$value'),
                    color: filled ? color : theme.colorScheme.onSurfaceVariant,
                    size: 32),
                ),
              ),
            );
          }),
        ),
        Center(child: Text(labels[rating.clamp(0,5).toInt()],
          style: theme.textTheme.bodySmall?.copyWith(color: rating == 0 ? theme.colorScheme.onSurfaceVariant : color))),
      ],
    );
  }
}
