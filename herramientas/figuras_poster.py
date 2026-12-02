import csv, sys, numpy as np, matplotlib
matplotlib.use('Agg'); import matplotlib.pyplot as plt
base = sys.argv[1]
rows=[r for r in csv.reader(l for l in open(base+'_muestras.csv',encoding='utf-8') if not l.startswith('#'))][1:]
t=np.array([float(r[1]) for r in rows]); cr=np.array([int(r[2]) for r in rows]); d=np.array([float(r[5]) for r in rows])
ev=[(float(r[1]),r[10]) for r in rows if r[10]]
sp=[r for r in csv.reader(l for l in open(base+'_espigas.csv',encoding='utf-8') if not l.startswith('#'))][1:]
sp=[dict(n=int(r[0]),ini=float(r[1]),pico=float(r[5]),tp=float(r[6]),dur=float(r[7])) for r in sp if r]
nb=len(d)//20
tb=t[:nb*20:20]; db=d[:nb*20].reshape(nb,20).mean(1); cb=cr[:nb*20].reshape(nb,20).mean(1)
med=np.full(nb,np.nan); um=np.full(nb,np.nan)
for i in range(60,nb):
    h=db[max(0,i-600):i]; m=np.median(h); med[i]=m; um[i]=3*1.4826*np.median(np.abs(h-m))
fmt=lambda x,_: f'{int(x//60)}:{int(x%60):02d}'
plt.rcParams.update({'font.size':13,'font.family':'DejaVu Sans'})
foot=('MycoSonic · ESP32, 20 muestras/s · electrodos de acero inoxidable en sustrato colonizado · divisor con 1 MΩ · '
      'una sesión (2 dic 2026), sin réplicas ni control')
# A: validación
fig,ax=plt.subplots(figsize=(15,6.5),dpi=200)
s=(tb>=0)&(tb<=540)
ax.plot(tb[s],cb[s],color='#1f5fbf',lw=2,label='lectura cruda (media 1 s)')
for te,lab in ev:
    if te<=540: ax.axvline(te,color='#6a3fc1',ls=':',lw=2)
ax.annotate('electrodo retirado\n(circuito abierto → 0)',xy=(100,150),xytext=(160,900),arrowprops=dict(arrowstyle='->',color='#6a3fc1'),color='#6a3fc1')
ax.annotate('electrodo reinsertado',xy=(121,3900),xytext=(170,2600),arrowprops=dict(arrowstyle='->',color='#6a3fc1'),color='#6a3fc1')
ax.set_xlim(0,540); ax.set_ylim(-100,4250); ax.xaxis.set_major_formatter(fmt)
ax.set_xlabel('Tiempo desde el inicio de la grabación (min:s)'); ax.set_ylabel('Lectura ADC (0–4095)')
ax.set_title('Validación del contacto: la señal depende del sustrato colonizado',loc='left',fontweight='bold')
ax.grid(alpha=.3); ax.legend(loc='lower right')
fig.text(0.01,0.01,foot,fontsize=10,color='#555'); fig.tight_layout(rect=(0,0.03,1,1))
fig.savefig(base+'_figA_validacion.png'); plt.close(fig)
# B: actividad
fig,ax=plt.subplots(figsize=(15,6.5),dpi=200)
s=tb>=540
ax.plot(tb[s],db[s],color='#1f5fbf',lw=1.8,label='Δ binado 1 s')
ax.plot(tb[s],(med+um)[s],color='#c77d00',ls='--',lw=1.5,label='umbral: mediana ± 3·1.4826·MAD (10 min)')
ax.plot(tb[s],(med-um)[s],color='#c77d00',ls='--',lw=1.5)
for e in sp:
    if e['ini']>=540:
        ax.axvspan(e['ini'],e['ini']+e['dur'],color='#c77d00',alpha=.13)
        y=e['pico']+med[int(round(e['tp']))]
        ax.plot(e['tp'],y,'^',color='#c77d00',ms=11)
        dx,dy=(-480,200) if e['n']==3 else (80,170)
        ax.annotate(f"evento candidato {e['n']}\n{e['pico']:+.0f} ADC sobre la mediana · {e['dur']:.0f} s",
                    xy=(e['tp'],y+8),xytext=(e['tp']+dx,dy),color='#8a5600',
                    arrowprops=dict(arrowstyle='->',color='#8a5600'))
ax.axhline(0,color='#999',lw=.8)
ax.set_xlim(540,tb[-1]); ax.xaxis.set_major_formatter(fmt); ax.set_ylim(-250,330)
ax.set_xlabel('Tiempo desde el inicio de la grabación (min:s)'); ax.set_ylabel('Δ binado 1 s (unidades ADC)')
ax.set_title('Sustrato colonizado en reposo: 2 eventos candidatos en 22 min',loc='left',fontweight='bold')
ax.grid(alpha=.3); ax.legend(loc='lower left')
fig.text(0.01,0.01,foot+'\nLectura cruda entre 3700 y 4000: zona no lineal del ADC, amplitudes aproximadas. Eventos candidatos sin causa confirmada.',fontsize=10,color='#555')
fig.tight_layout(rect=(0,0.06,1,1)); fig.savefig(base+'_figB_actividad.png'); plt.close(fig)
print('ok', [ (e['n'],e['ini']) for e in sp])
