// A light wash over the empty part of the glass. The stronger day-mode
// edge is set on the scene, so even the lightest skin stays readable.
export function GlassPaint({ id, latte }: { id: string; latte: boolean }) {
  const light = "var(--liquid-light)",
    color = "var(--liquid)",
    deep = "var(--liquid-deep)",
    edge = "var(--glass-edge)";
  return (
    <>
      <linearGradient id={id + "-glass"} x2="1" y2=".6">
        <stop stopColor={light} stopOpacity=".14" />
        <stop offset=".25" stopColor={light} stopOpacity=".025" />
        <stop offset=".75" stopColor={light} stopOpacity=".04" />
        <stop offset="1" stopColor={light} stopOpacity=".16" />
      </linearGradient>
      <linearGradient id={id + "-edge"} x2=".95" y2="1">
        <stop stopColor={edge} stopOpacity=".85" />
        <stop offset=".4" stopColor={edge} stopOpacity=".38" />
        <stop offset=".8" stopColor={edge} stopOpacity=".73" />
        <stop offset="1" stopColor={edge} stopOpacity=".5" />
      </linearGradient>
      <linearGradient id={id + "-liquid"} x2=".085" y2="1">
        <stop stopColor={light} stopOpacity=".79" />
        {latte && <stop offset=".045" stopColor="#dfa267" stopOpacity=".88" />}
        <stop offset=".09" stopColor={color} stopOpacity=".86" />
        <stop offset=".44" stopColor={color} stopOpacity=".68" />
        <stop offset=".67" stopColor={color} stopOpacity=".63" />
        <stop offset="1" stopColor={deep} stopOpacity=".85" />
      </linearGradient>
      <radialGradient id={id + "-wash"} cx=".43" cy=".42" r=".62">
        <stop stopColor={light} stopOpacity=".24" />
        <stop offset=".68" stopColor={color} stopOpacity=".17" />
        <stop offset="1" stopColor={color} stopOpacity=".22" />
      </radialGradient>
      <radialGradient
        id={id + "-bubble"}
        cx=".55"
        cy=".58"
        r=".56"
        fx=".45"
        fy=".65"
      >
        <stop stopColor={light} stopOpacity=".08" />
        <stop offset=".58" stopColor={light} stopOpacity=".35" />
        <stop offset=".9" stopColor="#fff" />
        <stop offset="1" stopColor={light} stopOpacity=".55" />
      </radialGradient>
    </>
  );
}
