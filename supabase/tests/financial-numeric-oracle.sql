-- Read-only synthetic financial oracle, independent of browser code and app tables.
WITH cases(name,initial) AS (VALUES
 ('empty',100.00::numeric),('mixed',100.00),('wins',0.00),('losses',5.00),
 ('flat',0.00),('unknown_date',20.00),('ties',100.00),('large_balance',35184372088832.00),
 ('fractional',0.00),('round_r',10.00),('stress_10000',10000.00)
), raw(case_name,id,pnl,risk,closed_at,deleted) AS (VALUES
 ('mixed','a',30.00::numeric,10.00::numeric,'2026-12-01T12:00:00Z'::timestamptz,false),
 ('mixed','b',-10,10,'2026-12-02T12:00:00Z',false),
 ('mixed','c',0,5,'2026-12-03T12:00:00Z',false),
 ('mixed','d',20,NULL,'2026-12-04T12:00:00Z',false),
 ('mixed','e',999,1,'2026-12-04T12:00:00Z',true),
 ('wins','a',0.29,3,'2026-12-31T21:59:59Z',false),
 ('wins','b',0.71,NULL,'2026-12-31T22:00:00Z',false),
 ('losses','a',-7,3,'2026-12-01T12:00:00Z',false),
 ('losses','b',-2,1,'2026-12-02T12:00:00Z',false),
 ('flat','a',0,10,'2026-12-01T12:00:00Z',false),
 ('flat','b',0,NULL,'2026-12-02T12:00:00Z',false),
 ('unknown_date','a',-3,3,'2026-12-01T12:00:00Z',false),
 ('unknown_date','b',7,2,NULL,false),
 ('ties','z',30,10,'2026-12-01T12:00:00.000001Z',false),
 ('ties','a',-10,10,'2026-12-01T12:00:00.000001Z',false),
 ('ties','0',-20,10,'2026-12-01T12:00:00.000002Z',false),
 ('large_balance','a',0.01,1,'2026-12-01T12:00:00Z',false),
 ('round_r','a',1,32,'2026-12-01T12:00:00Z',false),
 ('round_r','b',-1,32,'2026-12-02T12:00:00Z',false),
 ('round_r','c',1,3,'2026-12-03T12:00:00Z',false)
), input AS (
 SELECT case_name,id,pnl::numeric(18,2) AS pnl,risk::numeric(18,2) AS risk,closed_at,deleted FROM raw
 UNION ALL
 SELECT 'fractional',lpad(n::text,4,'0'),(CASE WHEN n%2=0 THEN 0.03 ELSE -0.01 END)::numeric(18,2),1::numeric(18,2),'2026-12-01T12:00:00Z'::timestamptz,false FROM generate_series(1,100) n
 UNION ALL
 SELECT 'stress_10000',lpad(n::text,6,'0'),
 (CASE WHEN n%9=0 THEN 0 ELSE ((n*73)%20001-10000)::numeric/100 END)::numeric(18,2),
 (CASE WHEN n%7=0 THEN NULL ELSE ((n*19)%3000+1)::numeric/100 END)::numeric(18,2),
 CASE WHEN n%97=0 THEN NULL ELSE '2023-01-01T21:59:59Z'::timestamptz+n*interval '4 hours'+(n%1000)*interval '1 microsecond' END,
 n%13=0 FROM generate_series(1,10000) n
), t AS (
 SELECT *, '2026-12-05T00:00:00Z'::timestamptz AS created_at,
 (CASE WHEN risk>0 THEN pnl/risk END)::numeric(22,4) AS r FROM input
), live AS (SELECT * FROM t WHERE NOT deleted),
 cash(case_name,id,type,amount,occurred_at) AS (VALUES
 ('mixed','cash-a','deposit',40.00::numeric,'2026-12-01T13:00:00Z'::timestamptz),
 ('mixed','cash-b','withdrawal',15.00,'2026-12-02T13:00:00Z'),
 ('mixed','cash-c','adjustment',-5.00,'2026-12-03T13:00:00Z'),
 ('unknown_date','cash-a','deposit',2.00,'2026-12-02T13:00:00Z')

 UNION ALL
 SELECT 'stress_10000','stress-cash-'||lpad(n::text,4,'0'),
 CASE n%3 WHEN 0 THEN 'deposit' WHEN 1 THEN 'withdrawal' ELSE 'adjustment' END,
 CASE n%3 WHEN 0 THEN 15.03::numeric WHEN 1 THEN 5.01::numeric ELSE -0.02::numeric END,
 '2023-01-01T22:00:00Z'::timestamptz+n*interval '10 days'
 FROM generate_series(1,120) n
), cash_signed AS (SELECT *,CASE WHEN type='withdrawal' THEN -amount ELSE amount END AS delta FROM cash),
 running AS (
 SELECT *,sum(pnl) OVER(PARTITION BY case_name ORDER BY coalesce(closed_at,created_at),created_at,id COLLATE "C" ROWS UNBOUNDED PRECEDING) AS net FROM live
), peaks AS (
 SELECT *,greatest(0,max(net) OVER(PARTITION BY case_name ORDER BY coalesce(closed_at,created_at),created_at,id COLLATE "C" ROWS UNBOUNDED PRECEDING)) - net AS dd FROM running
), daily_events AS (
 SELECT case_name,((closed_at AT TIME ZONE 'UTC')+interval '2 hours')::date AS trade_day,pnl,0::numeric AS flow FROM live WHERE closed_at IS NOT NULL
 UNION ALL SELECT case_name,((occurred_at AT TIME ZONE 'UTC')+interval '2 hours')::date,0,delta FROM cash_signed
), days AS (
 SELECT case_name,trade_day,sum(pnl) AS pnl,sum(flow) AS flow FROM daily_events GROUP BY case_name,trade_day
), dated AS (
 SELECT case_name,trade_day,sum(pnl) OVER(PARTITION BY case_name ORDER BY trade_day) AS cumulative,sum(pnl+flow) OVER(PARTITION BY case_name ORDER BY trade_day) AS equity_delta FROM days
), totals AS (
 SELECT c.name,c.initial,count(l.id) AS n,count(*) FILTER(WHERE l.pnl>0) AS wins,
 count(*) FILTER(WHERE l.pnl<0) AS losses,count(*) FILTER(WHERE l.pnl=0) AS flat,
 coalesce(sum(l.pnl),0) AS net,coalesce(sum(l.pnl) FILTER(WHERE l.pnl>0),0) AS profit,
 coalesce(-sum(l.pnl) FILTER(WHERE l.pnl<0),0) AS loss,avg(l.r) AS mean_r,
 count(l.r) AS r_count FROM cases c LEFT JOIN live l ON l.case_name=c.name GROUP BY c.name,c.initial
), answer AS (
 SELECT s.name,jsonb_build_object(
 'name',s.name,'initial',s.initial::text,
 'trades',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'final_net_pnl',pnl::text,'initial_risk_amount',risk::text,'r_multiple',r::text,'closed_at',closed_at,'created_at',created_at,'deleted_at',CASE WHEN deleted THEN '2026-12-06T00:00:00Z' END) ORDER BY id COLLATE "C" DESC) FROM t WHERE case_name=s.name),'[]'::jsonb),
 'cash',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'type',type,'amount',amount::text,'occurred_at',occurred_at) ORDER BY id) FROM cash WHERE case_name=s.name),'[]'::jsonb),
 'expected',jsonb_build_object('count',n,'wins',wins,'losses',losses,'breakeven',flat,'net',net::text,'profit',profit::text,'loss',loss::text,'rCount',r_count,
 'winRate',(wins::numeric/nullif(n,0))::text,'profitFactor',CASE WHEN loss>0 THEN (profit/loss)::text WHEN profit>0 THEN 'Infinity' END,
 'averageWin',(profit/nullif(wins,0))::text,'averageLoss',(loss/nullif(losses,0))::text,
 'payoffRatio',((profit/nullif(wins,0))/(loss/nullif(losses,0)))::text,
 'expectancy',(net/nullif(n,0))::text,'meanR',mean_r::text,
 'drawdown',coalesce((SELECT max(dd) FROM peaks WHERE case_name=s.name),0)::text,
 'equity',(initial+net+coalesce((SELECT sum(delta) FROM cash_signed WHERE case_name=s.name),0))::text,
 'sequence',coalesce((SELECT jsonb_agg(jsonb_build_array(id,net::text,dd::text) ORDER BY coalesce(closed_at,created_at),created_at,id COLLATE "C") FROM peaks WHERE case_name=s.name),'[]'::jsonb),
 'dated',coalesce((SELECT jsonb_agg(jsonb_build_array(trade_day::text,cumulative::text,(initial+equity_delta)::text) ORDER BY trade_day) FROM dated WHERE case_name=s.name),'[]'::jsonb),
 'months',coalesce((SELECT jsonb_agg(jsonb_build_array(m,n,net::text) ORDER BY m) FROM (SELECT to_char((closed_at AT TIME ZONE 'UTC')+interval '2 hours','YYYY-MM') AS m,count(*) AS n,sum(pnl) AS net FROM live WHERE case_name=s.name AND closed_at IS NOT NULL GROUP BY 1) monthly),'[]'::jsonb)
 )) AS payload FROM totals s
)
SELECT jsonb_agg(payload ORDER BY name) AS financial_cases FROM answer;
