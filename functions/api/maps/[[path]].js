import { success, error } from '../../_helpers.js';

const PHAYAO_LAT = 19.17031;
const PHAYAO_LNG = 99.90916;
// Bounding box covering Phayao province (left,top,right,bottom)
const PHAYAO_VIEWBOX = '99.50,19.72,100.55,18.72';

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function extractThaiAddress(addr = {}) {
  const tambon = addr.suburb || addr.quarter || addr.Tambon || addr.subdistrict || addr.village || addr.hamlet || addr.town || '';
  const amphoe = addr.city_district || addr.district || addr.county || addr.municipality || addr.city || '';
  const province = addr.state || addr.province || addr.region || '';
  return {
    tambon: String(tambon).replace(/^(ตำบล|ต\.|แขวง)\s*/i, '').trim(),
    amphoe: String(amphoe).replace(/^(อำเภอ|อ\.|เขต)\s*/i, '').trim(),
    province: String(province).replace(/^(จังหวัด|จ\.)\s*/i, '').trim(),
    road: addr.road || '',
    place_name: addr.amenity || addr.building || addr.office || addr.school || addr.tourism || addr.shop || ''
  };
}

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  const headers = {
    'User-Agent': 'PPK-DriveHub/1.0 (Contact: admin@ppk.ac.th)'
  };

  try {
    if (path.includes('/maps/search')) {
      const q = url.searchParams.get('q');
      if (!q) return error('Missing query', 400);

      // Single Nominatim request (respects 1 req/s rate limit) biased to Phayao
      const searchUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=th&accept-language=th&viewbox=${PHAYAO_VIEWBOX}&bounded=0&limit=15&q=${encodeURIComponent(q)}`;
      const res = await fetch(searchUrl, { headers });
      if (!res.ok) {
        return success([]);
      }
      const data = await res.json().catch(() => []);

      const merged = [];
      const seen = new Set();
      for (const item of (Array.isArray(data) ? data : [])) {
        const key = item.place_id || `${item.lat},${item.lon},${item.display_name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);
        const dist = (!isNaN(lat) && !isNaN(lon)) ? haversineKm(PHAYAO_LAT, PHAYAO_LNG, lat, lon) : 99999;
        const thai_address = extractThaiAddress(item.address || {});
        const isPhayao = /พะเยา|phayao/i.test(thai_address.province || item.display_name || '');
        merged.push({
          ...item,
          thai_address,
          distance_km: Math.round(dist * 10) / 10,
          _isPhayao: isPhayao
        });
      }

      // Always prioritize places in Phayao first, then sort by closest distance to Phayao
      merged.sort((a, b) => {
        if (a._isPhayao !== b._isPhayao) return a._isPhayao ? -1 : 1;
        return a.distance_km - b.distance_km;
      });

      const enriched = merged.slice(0, 12).map(({ _isPhayao, ...rest }) => rest);
      return success(enriched);
    }

    if (path.includes('/maps/reverse')) {
      const lat = url.searchParams.get('lat');
      const lng = url.searchParams.get('lng') || url.searchParams.get('lon');
      if (!lat || !lng) return error('Missing lat/lng', 400);
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&accept-language=th&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`, { headers });
      if (!res.ok) return success({ display_name: '', name: '', tambon: '', amphoe: '', province: '', road: '', place_name: '' });
      const data = await res.json().catch(() => ({}));
      const parsed = extractThaiAddress(data?.address || {});
      return success({
        display_name: data?.display_name || '',
        name: data?.name || parsed.place_name || '',
        ...parsed,
        raw_address: data?.address || {}
      });
    }

    if (path.includes('/maps/route')) {
      const coords = url.searchParams.get('coords');
      if (!coords) return error('Missing coords', 400);
      const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`, { headers });
      if (!res.ok) return success({ code: 'Error', routes: [] });
      const data = await res.json().catch(() => ({ code: 'Error', routes: [] }));
      return success(data);
    }

    return error('Not Found', 404);
  } catch (err) {
    return error(err.message, 500);
  }
}
