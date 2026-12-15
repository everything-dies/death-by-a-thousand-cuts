export const context = () => ({ count: 0 });

export const increment = ({
  context: { count },
}: {
  context: { count: number };
}) => ({
  count: count + 1,
});

export const reachesGoal = ({
  context: { count },
  props: { goal },
}: {
  context: { count: number };
  props: { goal: number };
}) => count + 1 >= goal;

export default () => ({
  counting: {
    on: {
      increment: [
        { guard: reachesGoal, actions: increment, target: "complete" },
        { actions: increment },
      ],
      reset: { actions: context },
    },
  },
  complete: { on: { reset: { actions: context, target: "counting" } } },
});
