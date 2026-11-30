function rsaSign(privateKeyPem, data) {
    let pem = privateKeyPem.replace(/-----BEGIN [A-Z0-9 ]+-----/g, "").replace(/-----END [A-Z0-9 ]+-----/g, "").replace(/\s/g, "");
    const binaryDer = Uint8Array.from(Buffer.from(pem, 'base64'));
    const importedKey = crypto.subtle.importKey("pkcs8", binaryDer, {
        name: "RSASSA-PKCS1-v1_5",
        hash: "SHA-256"
    }, false, ["sign"]);
    const signatureBuffer = crypto.subtle.sign({
        name: "RSASSA-PKCS1-v1_5"
    }, importedKey, new TextEncoder().encode(data));
    return Buffer.from(signatureBuffer).toString('base64');
}
globalThis.rsaSign = rsaSign;

var rule = {
    类型: '影视',
    title: '薏米短剧app',
    host: 'https://yimi-api.zhangyue.com',
    url: '/bookstore/local/visual/channel/list?key=fyclass&p1=1750574688516674369&p16=22081212C&p2=341201&p21=10&p22=15&p24=0&p25=21200&p28=cca83346da195d11&p29=zy9351ae&p3=102120009&p31=29d1af74b128f29f&p33=com.zhangyue.app.shortplay&p34=force_fsg_nav_bar&p35=BUZGFVakskazFWG2XwZ/LNs4fOnQczc4iivy1qLFvZqmerp2Abe2hv5Tu1jOHQJO5PGANizg3JbzgaTOon0qkmQ==&p4=501609&p5=16&p7=cca83346da195d11&p9=3&page=fypage&pc=10&usr=tj1290623468&zyeid=4fc4c6737a87b603e1b8ce9210032bae',
    searchUrl: '/bookstore/search/recommend_data?keyword=**&p1=1750574688516674369&p16=22081212C&p2=341201&p21=3&p22=15&p24=0&p25=21200&p28=cca83346da195d11&p29=zy9351ae&p3=102120009&p31=29d1af74b128f29f&p33=com.zhangyue.app.shortplay&p34=force_fsg_nav_bar&p35=BUZGFVakskazFWG2XwZ/LNs4fOnQczc4iivy1qLFvZqmerp2Abe2hv5Tu1jOHQJO5PGANizg3JbzgaTOon0qkmQ==&p4=501609&p5=16&p7=cca83346da195d11&p9=3&page=fypage&pc=10&resource_type=short_play&size=10&sort=1&source_type=0,1&type=0&usr=tj1290623468&zyeid=4fc4c6737a87b603e1b8ce9210032bae',
    searchable: 2,
    quickSearch: 1,
    filterable: 1,
    headers: {},
    timeout: 5000,
    class_name: '精选&逆袭&复仇&恋爱&重生&古风&神医&言情&都市&悬疑&历史',
    class_url: 'channel_c6f50cd9&channel_a8e10abc&channel_d26dd434&channel_75afe84a&channel_2272aac5&channel_73190d4f&channel_2d7eae6b&channel_614820bd&channel_13dfce8b&channel_861b9642&channel_18157927',
    预处理: $js.toString(() => {
        rule.privateKey = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDwCPsMptVn80Im4VVfJ2uAkjs7NpJzzsyGxleK1uN9ux/KTiY2o8kiXcRIcAYVChfdX4ywUs0jrjh8iTcC91r6qgeBaDS8wWsL5bZrn7O/8sqq2hbizV4AvvsqhxVJzRUJZjbNOcMZOPJoeL5K4U4YsiOyV8a9lt5C6zEC4Qy0xjscvOTGyVTqtWeJedEedXtiKLQxAiy6OKJxyHQqdwMHUfAgAbLzAHcVpg1RSXwud+5vtTJNXOXT98FHoFDcRIEcHiiqfU9dskzAhG2nPbFujO+YFq9tZBrWmrhPaXcHfXZqtEYePM4vuvMYjhmANdG4Ehl6pN9nuEaLZ+L35/3nAgMBAAECggEBAOe+M+s2E2ll8WMqQEs6+s5J4Ee9201Vxh8E1TYlW8Ni60FdjAVKwgCc+Mla5nRfp0TCYElH1+hv5vdNXsBNYhgKGm701Z27O4dkA2gK6vcSCFtFbb0Qu4YK3OFlQ8dZ6cqGVbhz4Qmz8k2s7UPMHKM5Mb+YgTc/tlxzR4FZF/RaY8MDpv6iMcXPY27xJzZAV1jROCXjZTZNYbgjsKDAbthRDkjMyuKCIdq7rAHrEyFSx3n7/uxnZYh42bXzWyyWudbkAJoq1ZYx+NyYj5TsN/WNoYbCPcX0Ko+CNnpkC/6qtQbHrBiMprnld67qdLCVhWpmOBYukXVPwFMJjOFlYKkCgYEA+WDh3LpitYSO6hn7mhnbqEQba13cutbJW9RQa0BjGf1OGXdqXpimcWK7viZYAKhLlyGWQmoWduDq4bjSRx7ZxY8pMtpIUWoVkKItD7D2yvmYN1guHNRpHlUIAsSH3HGwQIeXy36hJcB5gC+3XgRVPz/juTMWJDC0usECNFz17bsCgYEA9miWi6JPnZ1ffQzAyE+P6vGC/Vrl7Uyr9gqxI/OkZa8bUqfZtGo5UDGSaGRUsoTsYiEJ8m5blPY0X4xr5x1kO6rfk0gHxn1OXlCP42yT2+CqQvjNO2DHOnWNryKjmAqaAITbmC2lgj0PiiPO32ZT3aXTOgwxTKbFP3LBDmwA18UCgYAQuEgsbmqz1OFoHLnbySQLEhXsiuyDsmbpu0BxEG4UjgEwf+sn0IBIVeBUjWmVEbOPvHbAmTBMZCQbYjLnBdCACGswt6Xln4E2o0j2Jl1Fmpp0C3t7/1nU6MqStO6O/yhcCztIL4NKbq82wvw+V3gHt5bjEePIJWPYqZwmOp1ahQKBgCqfHKs6gBr7RbETq6T6XiJ9c/Lu7iaFxJjicJGPazhLeaZqcjXKye8dI/36nMvkQh8XJ+lPPXgeviBo4aEwbE4F2HZZVz72HcAin0DvXwQBcHH1J0rGCrAJ9V/91d5OtySv1mwUOTS16yIx3260/HyyWj8ILN7dWfEHoG0mMV8hAoGBAI0KBzR9WfzxNKI4ZqRD9/sN+SH4oxymo2oJ+FnOW7hk1E0EyrsGzIDCrS/f7MPzLJI7F4DULsrU5RIQyouIybZra29Vqe4L8kdIae5O0R4Y2r7gt/yWo4cWnW53Q0f5o7mzV10Dc8ewuT1DyJrt25dMWsGsP8rQ/0pVUBLEf93b
-----END PRIVATE KEY-----`;
    }),
    play_parse: true,
    lazy: $js.toString(() => {
        input = {
            url: input,
            parse: 0
        };
    }),
    double: true,
    一级: $js.toString(() => {
        let d = [];
        let str1 = input.split("?")[1];
        let str2 = input.split("?")[0].split('.com')[1];
        let x_sig_timestamp = String(Math.floor(new Date().getTime()));
        let str3 = "&" + str1 + "&" + str2 + "&" + x_sig_timestamp + "&AAF4IWZnITkqeX4hJCB5eio4IWc4IH4=";
        let sign = rsaSign(rule.privateKey, str3);
        let html = JSON.parse(request(input, {
            headers: {
                "x-appid": "zy9351ae",
                "x-sig-timestamp": x_sig_timestamp,
                "x-sig-alg": "RSA-SHA256",
                "x-sig-sign": sign,
                "x-sig-ver": "v1.1",
                "x-sig-sec": "AAF4IWZnITkqeX4hJCB5eio4IWc4IH4=",
                "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 15; 22081212C Build/AQ3A.241006.001)"
            }
        })).body.list[0];
        let list = html.short_plays;
        list.forEach(data => {
            d.push({
                title: data.short_play_name,
                desc: "热度值:" + data.favor_count_format,
                img: data.cover_url,
                url: data.id
            });
        });
        setResult(d);
    }),
    二级: $js.toString(() => {
        let play_id = orId;
        let path = "/video/client/short_play/episode_list";
        let originalStr1 = "end_id=30&p1=1750574688516674369&p16=22081212C&p2=341201&p21=10&p22=15&p24=0&p25=21200&p28=cca83346da195d11&p29=zy9351ae&p3=102120009&p31=29d1af74b128f29f&p33=com.zhangyue.app.shortplay&p34=force_fsg_nav_bar&p35=BUZGFVakskazFWG2XwZ/LNs4fOnQczc4iivy1qLFvZqmerp2Abe2hv5Tu1jOHQJO5PGANizg3JbzgaTOon0qkmQ==&p4=501609&p5=16&p7=cca83346da195d11&p9=3&pc=10&play_id={play_id}&start_id=1&usr=tj1290623468&zyeid=4fc4c6737a87b603e1b8ce9210032bae";

        let pageSize = 30;
        let start_id = 1;
        let total = 999999;
        let episodes = [];
        let body = {};

        function replaceParam(str, key, value) {
            var re = new RegExp("(" + key + "=)[^&]*");
            return str.replace(re, "$1" + value);
        }

        while (start_id <= total) {
            let end_id = start_id + pageSize - 1;
            let str1 = originalStr1.replace("{play_id}", play_id);
            str1 = replaceParam(str1, "start_id", start_id);
            str1 = replaceParam(str1, "end_id", end_id);

            let x_sig_timestamp = String(Math.floor(new Date().getTime()));
            let str3 = "&" + str1 + "&" + path + "&" + x_sig_timestamp + "&" + "AAFzKmZkKjIqenUqJCNycSo7Kmw4I3U=";
            let sign = rsaSign(rule.privateKey, str3);

            let url = rule.host + path + "?" + str1;
            let res = request(url, {
                headers: {
                    "x-appid": "zy9351ae",
                    "x-sig-timestamp": x_sig_timestamp,
                    "x-sig-alg": "RSA-SHA256",
                    "x-sig-sign": sign,
                    "x-sig-ver": "v1.1",
                    "x-sig-sec": "AAFzKmZkKjIqenUqJCNycSo7Kmw4I3U=",
                    "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 15; 22081212C Build/AQ3A.241006.001)"
                }
            });

            let json = JSON.parse(res);
            body = json.body || {};
            let list = body.episode_list || [];

            if (list.length === 0) break;

            if (start_id === 1) {
                total = body.target_count || total;
            }

            list.forEach(ep => {
                let playUrl = ep.play_url;
                if (/zhangyuecdn/.test(playUrl)) {
                    playUrl = "https://mother-t.d.ireader.com" + playUrl.split("com")[1];
                }
                episodes.push("第" + ep.order + "集$" + playUrl);
            });

            start_id += pageSize;
        }

        VOD = {
            vod_id: play_id, 
            vod_name: body.name,
            vod_content: body.introduce,                      
            vod_play_from: '掌阅短剧',
            vod_play_url: episodes.join('#')
        };
    }),
    搜索: $js.toString(() => {
        let d = [];
        let str1 = input.split("?")[1];
        let str2 = input.split("?")[0].split('.com')[1];
        let x_sig_timestamp = String(Math.floor(new Date().getTime()));
        let str3 = "&" + str1 + "&" + str2 + "&" + x_sig_timestamp + "&AAF4IWZnITkqeX4hJCB5eio4IWc4IH4=";
        let sign = rsaSign(rule.privateKey, str3);
        let html = JSON.parse(request(input, {
            headers: {
                "x-appid": "zy9351ae",
                "x-sig-timestamp": x_sig_timestamp,
                "x-sig-alg": "RSA-SHA256",
                "x-sig-sign": sign,
                "x-sig-ver": "v1.1",
                "x-sig-sec": "AAF4IWZnITkqeX4hJCB5eio4IWc4IH4=",
                "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 15; 22081212C Build/AQ3A.241006.001)"
            }
        })).body.short_play;
        let list = html.list;
        list.forEach(data => {
            d.push({
                title: data.name,
                desc: "播放量:" + data.popularity,
                img: data.pic,
                url: data.id
            });
        });
        setResult(d);
    })

};