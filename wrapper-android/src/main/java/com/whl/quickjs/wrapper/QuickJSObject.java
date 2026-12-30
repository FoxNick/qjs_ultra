package com.whl.quickjs.wrapper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Created by Harlon Wang on 2024/2/12.
 */
public class QuickJSObject implements JSObject {
    private final ConcurrentHashMap<Class<?>, BindingContext> bindingContextMap = new ConcurrentHashMap<>();
    private final QuickJSContext context;
    private final long pointer;
    private int refCount;
    private Throwable stackTrace;

    public QuickJSObject(QuickJSContext context, long pointer) {
        this.context = context;
        this.pointer = pointer;
        refCount++;
    }

    @Override
    public long getPointer() {
        return pointer;
    }

    @Override
    public QuickJSContext getContext() {
        return context;
    }

    @Override
    public Object get(String name) {
        checkRefCountIsZero();
        return context.getProperty(this, name);
    }

    @Override
    public void setStackTrace(Throwable stackTrace) {
        this.stackTrace = stackTrace;
    }

    @Override
    public Throwable getStackTrace() {
        return stackTrace;
    }

    @Override
    public void setObject(String name, Object o) {
        checkRefCountIsZero();
        context.setProperty(this, name, o);
    }

    @Override
    public void set(String name, String value) {
        setObject(name, value);
    }

    @Override
    public void set(String name, int value) {
        setObject(name, value);
    }

    @Override
    public void set(String name, long value) {
        setObject(name, value);
    }

    @Override
    public void set(String name, JSObject value) {
        setObject(name, value);
    }

    @Override
    public void set(String name, boolean value) {
        setObject(name, value);
    }

    @Override
    public void set(String name, double value) {
        setObject(name, value);
    }

    @Override
    public void set(String name, byte[] value) {
        setObject(name, value);
    }

    @Override
    public void set(String name, JSCallFunction value) {
        setObject(name, value);
    }

    @Override
    public String getString(String name) {
        Object value = get(name);
        return value instanceof String ? (String) value : null;
    }

    @Override
    public Integer getInteger(String name) {
        Object value = get(name);
        return value instanceof Integer ? (Integer) value : null;
    }

    @Override
    public Boolean getBoolean(String name) {
        Object value = get(name);
        return value instanceof Boolean ? (Boolean) value : null;
    }

    @Override
    public Double getDouble(String name) {
        Object value = get(name);
        return value instanceof Double ? (Double) value : null;
    }

    @Override
    public Long getLong(String name) {
        Object value = get(name);
        return value instanceof Long ? (Long) value : null;
    }

    @Override
    public byte[] getBytes(String name) {
        Object value = get(name);
        return value instanceof byte[] ? (byte[]) value : null;
    }

    @Override
    public JSObject getJSObject(String name) {
        Object value = get(name);
        return value instanceof JSObject ? (JSObject) value : null;
    }

    @Override
    public JSFunction getJSFunction(String name) {
        Object value = get(name);
        return value instanceof JSFunction ? (JSFunction) value : null;
    }

    @Override
    public JSArray getJSArray(String name) {
        Object value = get(name);
        return value instanceof JSArray ? (JSArray) value : null;
    }

    @Override
    public JSArray getNames() {
        checkRefCountIsZero();
        return (JSArray) context.getOwnPropertyNames(this);
    }

    @Override
    public void release() {
        if (isRefCountZero()) {
            return;
        }
        refCount--;
        context.freeValue(this);
    }

    @Override
    public void hold() {
        checkRefCountIsZero();
        refCount++;
        context.hold(this);
    }

    @Override
    public boolean getHas(String key) {
        checkRefCountIsZero();
        return context.contains(this, key);
    }

    private String[] getKeys() {
        checkRefCountIsZero();
        return context.getKeys(this);
    }
	
    @Override
    public void decrementRefCount() {
        checkRefCountIsZero();
        refCount--;
    }

    @Override
    public int getRefCount() {
        return refCount;
    }

    @Override
    public String stringify() {
        checkRefCountIsZero();
        return context.stringify(this);
    }

    @Override
    public boolean isAlive() {
        return !isRefCountZero();
    }

    public void checkRefCountIsZero() {
        if (isRefCountZero()) {
            throw new QuickJSException("The call threw an exception, the reference count of the current object has already reached zero.");
        }
    }

    @Override
    public boolean isRefCountZero() {
        return refCount == 0;
    }

    @Override
    public String toString() {
        checkRefCountIsZero();
        JSFunction toString = getJSFunction("toString");
        if (toString == null) {
            return super.toString();
        }
        try {
            return (String) toString.call();
        } finally {
            toString.release();
        }
    }

    @Override
    public String toJsonString() {
        return stringify();
    }

    @Override
    public JSONObject toJsonObject() {
        return toJsonObject(true);
    }

    @Override
    public JSONObject toJsonObject(boolean isNative) {
        checkRefCountIsZero();
        JSONObject jsonObject = new JSONObject();
        if(isNative) {
            String[] keys = getKeys();
            for (String key : keys) {
                Object obj = this.get(key);
                if (obj == null) {
                    continue;
                }
                if (obj instanceof JSObject) {
                    try {
                        if (obj instanceof JSFunction) {
                            // unsupported
                        } else if (obj instanceof JSArray) {
                            jsonObject.put(key, ((JSArray) obj).toJsonArray());
                        } else {
                            jsonObject.put(key, ((JSObject) obj).toJsonObject());
                        }
                    } catch (JSONException e) {
                        e.printStackTrace();
                    } finally {
                        ((JSObject) obj).release();
                    }
                } else if (obj instanceof Number || obj instanceof String || obj instanceof Boolean) {
                    try {
                        jsonObject.put(key, obj);
                    } catch (JSONException e) {
                        e.printStackTrace();
                    }
                }
            }
        } else {
            JSArray names = getNames();
            try {
                JSONArray json = names.toJsonArray();
                for (int i = 0; i < json.length(); i++) {
                    String key = json.optString(i);
                    Object obj = this.get(key);
                    if (obj == null) {
                        continue;
                    }
                    if (obj instanceof JSObject) {
                        try {
                            if (obj instanceof JSFunction) {
                                // unsupported
                            } else if (obj instanceof JSArray) {
                                jsonObject.put(key, ((JSArray) obj).toJsonArray());
                            } else {
                                jsonObject.put(key, ((JSObject) obj).toJsonObject());
                            }
                        } catch (JSONException e) {
                            e.printStackTrace();
                        } finally {
                            ((JSObject) obj).release();
                        }
                    } else if (obj instanceof Number || obj instanceof String || obj instanceof Boolean) {
                        try {
                            jsonObject.put(key, obj);
                        } catch (JSONException e) {
                            e.printStackTrace();
                        }
                    }
                }
            } finally {
                names.release();
            }
        }
        return jsonObject;
    }

    @Override
    public int hashCode() {
        return Arrays.hashCode(new long[]{pointer});
    }

    @Override
    public void bind(final Object callbackReceiver) throws QuickJSException {
        Objects.requireNonNull(callbackReceiver);
        checkRefCountIsZero();

        BindingContext bindingContext = getBindingContext(callbackReceiver.getClass());
        Map<String, Method> functionMap = bindingContext.getFunctionMap();

        Method contextSetter = bindingContext.getContextSetter();
        if (contextSetter != null) {
            try {
                contextSetter.invoke(callbackReceiver, this.context);
            } catch (Exception e) {
                throw new QuickJSException(
                        e.getMessage());
            }
        }

        if (!functionMap.isEmpty()) {
            for (Map.Entry<String, Method> entry : functionMap.entrySet()) {
                String functionName = entry.getKey();
                final Method functionMethod = entry.getValue();
                try {
                    set(functionName, new JSCallFunction() {
                        @Override
                        public Object call(Object... args) {
                            try {
                                return functionMethod.invoke(callbackReceiver, args);
                            } catch (Exception e) {
                                throw new QuickJSException(
                                        e.getMessage());
                            }
                        }
                    });
                } catch (Exception e) {
                    throw new QuickJSException(
                            e.getMessage());
                }
            }
        }
    }

    @Override
    public HashMap<String, Object> toMap() {
        return toMap(null);
    }

    @Override
    public ArrayList<Object> toArray() {
        return toArray(null);
    }

    @Override
    public HashMap<String, Object> toMap(MapFilter filter) {
        return toMap(filter, null);
    }

    @Override
    public HashMap<String, Object> toMap(MapFilter filter, Object extra) {
        HashMap<String, Object> objectMap = new HashMap<>();
        HashSet<Long> circulars = new HashSet<>();
        convertToMap(this, objectMap, circulars, filter, extra);
        circulars.clear();
        return objectMap;
    }

    @Override
    public ArrayList<Object> toArray(MapFilter filter, Object extra) {
        throw new UnsupportedOperationException("Object types are not yet supported for conversion to array. You should use toMap.");

    }

    @Override
    public ArrayList<Object> toArray(MapFilter filter) {
        return toArray(filter, null);
    }

    /**
     * 注意点：针对循环引用的处理方式，会把循环引用的对象变成空 map 或者空 list。
     */
    protected void convertToMap(Object target, Object map, HashSet<Long> circulars, MapFilter filter, Object extra) {
        long targetPointer = ((JSObject) target).getPointer();
        circulars.add(targetPointer);
        try {
            boolean isArray = target instanceof JSArray;
            JSArray array = isArray ? (JSArray) target : ((JSObject) target).getNames();
            try {
                int length = array.length();
                for (int i = 0; i < length; i++) {
                    String key = null;
                    Object value;
                    if (isArray) {
                        value = array.get(i);
                    } else {
                        key = (String) array.get(i);
                        if (filter != null && filter.shouldSkipKey(key, targetPointer, extra)) {
                            continue;
                        }
                        value = ((JSObject) target).get(key);
                    }

                    if (value instanceof JSObject) {
                        long valuePointer = ((JSObject) value).getPointer();
                        if (circulars.contains(valuePointer)) {
                            // Circular reference: drop the extra reference, no recursion.
                            ((JSObject) value).release();
                            continue;
                        }
                    }

                    if (value instanceof JSFunction) {
                        // Unsupported type.
                        ((JSFunction) value).release();
                        continue;
                    }

                    if (value instanceof JSArray) {
                        ArrayList<Object> list = new ArrayList<>(((JSArray) value).length());
                        convertToMap(value, list, circulars, filter, extra);
                        if (map instanceof HashMap) {
                            ((HashMap<String, Object>) map).put(key, list);
                        } else if (map instanceof ArrayList){
                            ((ArrayList<Object>) map).add(list);
                        }
                        ((JSArray) value).release();
                        continue;
                    }

                    if (value instanceof JSObject) {
                        HashMap<String, Object> valueMap = new HashMap<>();
                        convertToMap(value, valueMap, circulars, filter, extra);
                        if (map instanceof HashMap) {
                            ((HashMap<String, Object>) map).put(key, valueMap);
                        } else if (map instanceof ArrayList){
                            ((ArrayList<Object>) map).add(valueMap);
                        }
                        ((JSObject) value).release();
                        continue;
                    }

                    // Primitive types.
                    if (map instanceof HashMap) {
                        ((HashMap<String, Object>) map).put(key, value);
                    } else if (map instanceof ArrayList){
                        ((ArrayList<Object>) map).add(value);
                    }
                }
            } finally {
                if (!isArray) {
                    array.release();
                }
            }
        } finally {
            circulars.remove(targetPointer);
        }
    }

    private BindingContext getBindingContext(Class<?> callbackReceiverClass) throws QuickJSException {
        Objects.requireNonNull(callbackReceiverClass);
        BindingContext bindingContext = bindingContextMap.get(callbackReceiverClass);
        if (bindingContext == null) {
            bindingContext = new BindingContext();
            Map<String, Method> functionMap = bindingContext.getFunctionMap();
            for (Method method : callbackReceiverClass.getMethods()) {
                boolean methodHandled = false;
                Function fan = method.getAnnotation(Function.class);
                if (fan != null) {
                    Function function = method.getAnnotation(Function.class);
                    String functionName = function.name();
                    if (functionName.length() == 0) {
                        functionName = method.getName();
                    }
                    if (!functionMap.containsKey(functionName)) {
                        functionMap.put(functionName, method);
                        methodHandled = true;
                    }
                }
                if (!methodHandled) {
                    ContextSetter can = method.getAnnotation(ContextSetter.class);
                    if (can != null) {
                        bindingContext.setContextSetter(method);
                    }
                }
            }
            bindingContextMap.put(callbackReceiverClass, bindingContext);
        }
        return bindingContext;
    }

}
