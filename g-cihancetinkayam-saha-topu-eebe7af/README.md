# Saha Topu

Mobil deneme sürümü. Top yerde kalır ve ayağa yapışmaz. Topu koşarak iterek sürersin. Maçtan önce mavi veya kırmızı takım ve 1v1’den 6v6’ya kadar maç boyutu seçilir. Saha, oyuncu sayısı arttıkça orantılı büyür. Kamera oyuncunun üstünde kalır. 1v1’de sahanın çoğu görünür; saha büyüdükçe görünen yer orantılı azalır, 6v6’da en az yarı saha görünür. Sahanın dışında piksel taraftarlı tribünler vardır. 6v6’da top kenardan çıkınca taç, kale çizgisinden çıkınca korner veya kale vuruşu olur. Maç 3 dakika sürer. Aynı oyunu açan iki kişi oda koduyla birbirine karşı oynayabilir. Maçı sunucu yürütür. Her oyuncu kendi hareketini hemen görür; top ve diğer oyuncular kısa bir gecikmeyle gelir. İkisi de aynı takımı seçerse katılan oyuncu diğer takıma alınır. Telefon dikey tutulunca oyun yan döner ve ekrana sığar. Sağ üstteki üç noktadan bot ve kaleciler kapatılabilir. Kaleye giren top fileye çarpınca file geri esner.

## Kontroller

- Sol çubuk: koş. Topa çarpınca top itilir.
- Güçlü vuruş: az basınca pas, çok basınca şut. Daha uzun basış daha sert vurur.
- Hafif vuruş: topu kısa iter, sürmeye yarar.
- Koş: basılı tutunca hızlanırsın. Bırakınca alttaki sprint barı dolar.
- Alttaki iki bar şut gücünü ve sprinti gösterir.
- Takım: Mavi soldan, Kırmızı sağdan oynar.
- Maç: 1v1, 2v2, 3v3, 4v4, 5v5 veya 6v6. Eksik oyuncuları botlar tamamlar.
- 6v6: top oyundan çıkınca taç, korner veya kale vuruşu verilir.
- Oda kur: 4 haneli kod çıkar. Diğer oyuncu kodu yazıp Katıl der.
- Üç nokta: botu veya kalecileri kaldırır ya da geri getirir.

Bilgisayarda WASD veya ok tuşlarıyla koşulur. Shift basılıyken koşulur. Boşluğa az basınca pas, çok basınca şut olur. Q hafif vuruştur. Direğe veya fileye çarpınca ses çıkar.

## Çalıştırma

```bash
npm install
npm run dev
```

Ayrı bir terminalde maç sunucusunu aç:

```bash
npm run server
```

Tarayıcıda `http://127.0.0.1:43147` adresini aç. Online maç `ws://127.0.0.1:8787` sunucusuna bağlanır.

```bash
npm run build
npm run preview
```
