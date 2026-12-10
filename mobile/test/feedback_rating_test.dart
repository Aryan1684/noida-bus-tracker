import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/feedback_rating.dart';

void main() {
  test('rating severity colors match in light and dark modes', () {
    for (final brightness in Brightness.values) {
      expect(feedbackRatingColor(1,brightness),feedbackRatingColor(2,brightness));
      expect(feedbackRatingColor(2,brightness),isNot(feedbackRatingColor(3,brightness)));
      expect(feedbackRatingColor(3,brightness),isNot(feedbackRatingColor(4,brightness)));
      expect(feedbackRatingColor(4,brightness),feedbackRatingColor(5,brightness));
    }
  });
  testWidgets('stars switch color and fill with the selected rating', (tester) async {
    var rating=0;
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: StatefulBuilder(
      builder:(context,setState)=>FeedbackRating(rating:rating,onChanged:(value)=>setState(()=>rating=value)),
    ))));
    expect(find.byIcon(Icons.star_border_rounded),findsNWidgets(5));
    for (final value in [5,3,1,2,4]) {
      await tester.tap(find.byKey(ValueKey('feedback-star-$value')));
      await tester.pumpAndSettle();
      expect(rating,value);
      expect(find.byIcon(Icons.star_rounded),findsNWidgets(value));
      final icon=tester.widget<Icon>(find.byKey(const ValueKey('feedback-star-1')));
      expect(icon.color,feedbackRatingColor(value,Brightness.light));
    }
  });
}
