// Natural cubic splines can overshoot the observations. Check the derivatives
// at each end of every equally spaced interval before using a smooth curve.
export function trendCurve(samples:readonly (number|null|undefined)[]) {
  if (samples.length<3 || !samples.every((v): v is number => typeof v==='number' && Number.isFinite(v))) return 'monotone'
  const values=samples
  const n=values.length-1
  const slopes=[1/2], derivatives=[1.5*(values[1]-values[0])]
  for (let i=1;i<=n;i++) {
    const scale=(i===n ? 2 : 4)-slopes[i-1]
    const rhs=3*(values[Math.min(i+1,n)]-values[i-1])
    slopes.push(1/scale)
    derivatives.push((rhs-derivatives[i-1])/scale)
  }
  for (let i=n-1;i>=0;i--) derivatives[i]-=slopes[i]*derivatives[i+1]
  // Ordered Bezier controls guarantee no invented extrema or bumps on flat days.
  for (let i=0;i<n;i++) {
    const delta=values[i+1]-values[i]
    const a=derivatives[i], b=derivatives[i+1]
    if (!delta || a*delta<0 || b*delta<0 || Math.abs(a+b)>3*Math.abs(delta)) return 'monotone'
  }
  return 'natural'
}
