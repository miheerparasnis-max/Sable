import sys; sys.path.insert(0,'/mnt/project-files/think_research/poc/cvi_kit/math')
import warnings; warnings.filterwarnings('ignore')
import cvi_stats as cs
from scipy import stats
def run(n,reps,bb,R,levels,sims=300):
    h1=sup=h2=0
    for _ in range(sims):
        df=cs.simulate(n_part=n,reps=reps,board_benefit=bb,R_true=R,levels=levels)
        m=df.groupby(["pid","cond"])["logrt"].mean().unstack()
        num=m.C-m.V; den=m.C-m.B
        h1+= stats.ttest_1samp(num-0.5*den,0,alternative='greater').pvalue<0.05 and den.mean()>0
        sup+= stats.ttest_1samp(num,0,alternative='greater').pvalue<0.05
        h2+= stats.ttest_1samp(m.J-m.V,0,alternative='greater').pvalue<0.05
    return round(h1/sims,2), round(sup/sims,2), round(h2/sims,2)
print("board_benefit(log) R_true n reps_per_level levels -> power H1 noninferiority, power V beats C, power H2")
print("bb R n reps/level levels -> H1 noninf, V beats C, H2")
for bb in (0.12,0.08,0.06):
  for n in (24,30,36):
    for reps in (8,12):
      print(bb,0.8,n,reps,(4,10),run(n,reps,bb,0.8,(4,10)),flush=True)
